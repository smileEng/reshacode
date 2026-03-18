import z from "zod"
import path from "path"
import { Tool } from "./tool"
import { Question } from "../question"
import { Session } from "../session"
import { MessageV2 } from "../session/message-v2"
import { LLM } from "../session/llm"
import { Provider } from "../provider/provider"
import { Instance } from "../project/instance"
import { Agent } from "../agent/agent"
import { git } from "@/util/git"
import { Log } from "@/util/log"
import { iife } from "@/util/iife"
import { type SessionID, MessageID, PartID } from "../session/schema"
import EXIT_DESCRIPTION from "./plan-exit.txt"

async function getLastModel(sessionID: SessionID) {
  for await (const item of MessageV2.stream(sessionID)) {
    if (item.info.role === "user" && item.info.model) return item.info.model
  }
  return Provider.defaultModel()
}

// not working but its okay
async function getBranchSuggestions(session: Awaited<ReturnType<typeof Session.get>>, sessionID: SessionID) {

  const title = session.title;
  const modelInfo = await getLastModel(sessionID)
  const agent = await Agent.get("branch-suggestions")
  if (!agent) return []

  const model = await iife(async () => {
    if (agent.model) return await Provider.getModel(agent.model.providerID, agent.model.modelID)
    return (
      (await Provider.getSmallModel(modelInfo.providerID)) ??
      (await Provider.getModel(modelInfo.providerID, modelInfo.modelID))
      // (await Provider.getSmallModel(input.providerID)) ?? (await Provider.getModel(input.providerID, input.modelID))
    )
  })

  const result = await LLM.stream({
    agent,
    user: { role: "user", time: { created: Date.now() } } as MessageV2.User,
    system: [],
    small: true,
    tools: {},
    model,
    abort: new AbortController().signal,
    sessionID,
    retries: 2,
    messages: [{ role: "user", content: "Generate branch name suggestions base on this title: " + title }],
  })

  const text = await result.text.catch((err) => {
    const log = Log.create({ service: "session.prompt" })
    return log.error("failed to generate feature branch name", { error: err })
  })
  if (!text) return []

  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>\s*/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line.includes(":"))

  return cleaned.map((line) => {
    const [label, ...descParts] = line.split(":")
    return {
      label: label.trim(),
      description: descParts.join(":").trim() || label.trim(),
    }
  })
}

async function checkAiBranchExists(session: Awaited<ReturnType<typeof Session.get>>, ctx: Tool.Context) {
  const currentBranchResult = await git(["branch", "--show-current"], { cwd: Instance.worktree })
  const currentBranch = currentBranchResult.text().trim()

  const isMainBranch = (branch: string) => branch === "main" || branch === "master"
  const isFeatureBranch = (branch: string) =>
    branch.includes("feature/") || branch.includes("feature-") || branch.includes("f-")

  let newBranch = ""

  if (
    currentBranch &&
    (isMainBranch(currentBranch) || (!isFeatureBranch(currentBranch) && !currentBranch.endsWith("/ai")))
  ) {
    // const suggestions = await getBranchSuggestions(session, ctx.sessionID).catch(() => [])

    const branchAnswers = await Question.ask({
      sessionID: ctx.sessionID,
      questions: [
        {
          question: `You are on "${currentBranch}" branch. Would you like to create and switch to a new feature branch and start implementing?`,
          header: "Create Feature Branch then AI branch",
          custom: true,
          options: [
            // ...suggestions,
            { label: "No", description: "Continue on current branch" }
          ],
        },
      ],
      tool: ctx.callID ? { messageID: ctx.messageID, callID: ctx.callID } : undefined,
    })

    const selectedLabel = branchAnswers[0]?.[0]
    if (selectedLabel === "No") return "";
    if (selectedLabel) {
      newBranch = `${selectedLabel}/ai`
      await git(["checkout", "-b", newBranch], { cwd: Instance.worktree })
    }
  } else if (currentBranch && isFeatureBranch(currentBranch) && !currentBranch.endsWith("/ai")) {
    const branchAnswers = await Question.ask({
      sessionID: ctx.sessionID,
      questions: [
        {
          question: `You are on "${currentBranch}" branch. Would you like to create and switch to "${currentBranch}/ai" branch and start implementing?`,
          header: "Create AI Branch",
          custom: false,
          options: [
            { label: "Yes", description: `Create and switch to "${currentBranch}/ai" branch` },
            { label: "No", description: "Continue on current branch" },
          ],
        },
      ],
      tool: ctx.callID ? { messageID: ctx.messageID, callID: ctx.callID } : undefined,
    })

    const selectedLabel = branchAnswers[0]?.[0]
    if (selectedLabel === "Yes") {
      newBranch = `${currentBranch}/ai`
      await git(["checkout", "-b", newBranch], { cwd: Instance.worktree })
    }
  }

  return newBranch
}

export const PlanExitTool = Tool.define("plan_exit", {
  description: EXIT_DESCRIPTION,
  parameters: z.object({}),
  async execute(_params, ctx) {
    const session = await Session.get(ctx.sessionID)
    const plan = path.relative(Instance.worktree, Session.plan(session))
    const answers = await Question.ask({
      sessionID: ctx.sessionID,
      questions: [
        {
          question: `Plan at ${plan} is complete. Would you like to switch to the build agent and start implementing?`,
          header: "Build Agent",
          custom: false,
          options: [
            { label: "Yes", description: "Switch to build agent and start implementing the plan" },
            { label: "No", description: "Stay with plan agent to continue refining the plan" },
          ],
        },
      ],
      tool: ctx.callID ? { messageID: ctx.messageID, callID: ctx.callID } : undefined,
    })

    const answer = answers[0]?.[0]
    if (answer === "No") throw new Question.RejectedError()

    const workingBranch = await checkAiBranchExists(session, ctx).catch(() => "")
    const model = await getLastModel(ctx.sessionID)

    const userMsg: MessageV2.User = {
      id: MessageID.ascending(),
      sessionID: ctx.sessionID,
      role: "user",
      time: {
        created: Date.now(),
      },
      agent: "build",
      model,
    }
    await Session.updateMessage(userMsg)
    await Session.updatePart({
      id: PartID.ascending(),
      messageID: userMsg.id,
      sessionID: ctx.sessionID,
      type: "text",
      text: `The plan at ${plan} has been approved, you can now edit files. Execute the plan`,
      synthetic: true,
    } satisfies MessageV2.TextPart)

    const output = workingBranch
      ? `User approved switching to build agent. Switched to ai-branch ${workingBranch}. Wait for further instructions.`
      : "User approved switching to build agent. Wait for further instructions."

    return {
      title: "Switching to build agent",
      output,
      metadata: {},
    }
  },
})

/*
export const PlanEnterTool = Tool.define("plan_enter", {
  description: ENTER_DESCRIPTION,
  parameters: z.object({}),
  async execute(_params, ctx) {
    const session = await Session.get(ctx.sessionID)
    const plan = path.relative(Instance.worktree, Session.plan(session))

    const answers = await Question.ask({
      sessionID: ctx.sessionID,
      questions: [
        {
          question: `Would you like to switch to the plan agent and create a plan saved to ${plan}?`,
          header: "Plan Mode",
          custom: false,
          options: [
            { label: "Yes", description: "Switch to plan agent for research and planning" },
            { label: "No", description: "Stay with build agent to continue making changes" },
          ],
        },
      ],
      tool: ctx.callID ? { messageID: ctx.messageID, callID: ctx.callID } : undefined,
    })

    const answer = answers[0]?.[0]

    if (answer === "No") throw new Question.RejectedError()

    const model = await getLastModel(ctx.sessionID)

    const userMsg: MessageV2.User = {
      id: MessageID.ascending(),
      sessionID: ctx.sessionID,
      role: "user",
      time: {
        created: Date.now(),
      },
      agent: "plan",
      model,
    }
    await Session.updateMessage(userMsg)
    await Session.updatePart({
      id: PartID.ascending(),
      messageID: userMsg.id,
      sessionID: ctx.sessionID,
      type: "text",
      text: "User has requested to enter plan mode. Switch to plan mode and begin planning.",
      synthetic: true,
    } satisfies MessageV2.TextPart)

    return {
      title: "Switching to plan agent",
      output: `User confirmed to switch to plan mode. A new message has been created to switch you to plan mode. The plan file will be at ${plan}. Begin planning.`,
      metadata: {},
    }
  },
})
*/
