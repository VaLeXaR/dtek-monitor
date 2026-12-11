import assert from "node:assert/strict"
import test from "node:test"

import { requestNoticeDecision } from "../src/llm.js"

const notice = "Аварійні відключення діють у всьому Києві."
const decision = {
  status: "affected",
  scope: "city",
  coverage: "full",
  evidence: notice,
}

function completion(result) {
  return Response.json({
    choices: [{ message: { content: JSON.stringify(result) } }],
  })
}

const options = { timeoutMs: 1000, sleepFn: async () => {} }

test("accepts a current outage explicitly reported in part of the selected district", async () => {
  const evidence =
    "Через аварію в мережі знеструмлений частково Деснянський район."
  const notice =
    "За наказом НЕК Укренерго сьогодні діють стабілізаційні відключення електроенергії. " +
    evidence +
    " Тут графіки не діють."
  const result = { status: "affected", scope: "district", evidence }

  for (const response of [result, { ...result, coverage: "partial" }]) {
    const request = async () => completion(response)
    assert.deepEqual(
      await requestNoticeDecision(request, notice, options),
      response,
    )
  }
})

test("retries a timeout and HTTP 503 with a fresh timeout per attempt", async () => {
  const signals = []
  const responses = [
    () => {
      throw new DOMException("Test timeout", "TimeoutError")
    },
    () => new Response(null, { status: 503 }),
    () => completion(decision),
  ]
  const request = async (_jsonMode, signal) => {
    signals.push(signal)
    return responses.shift()()
  }

  assert.deepEqual(await requestNoticeDecision(request, notice, options), decision)
  assert.equal(signals.length, 3)
  assert.equal(new Set(signals).size, 3)
})

test("counts JSON fallback and inconclusive results toward the three-request limit", async () => {
  const modes = []
  const responses = [
    new Response("unsupported response_format", { status: 400 }),
    completion({
      status: "unknown",
      scope: "unknown",
      coverage: "unknown",
      evidence: "",
    }),
    new Response("invalid JSON"),
    completion(decision),
  ]
  const request = async (jsonMode) => {
    modes.push(jsonMode)
    return responses.shift()
  }

  await assert.rejects(
    requestNoticeDecision(request, notice, options),
    /Не отримано результату за 3 спроби/,
  )
  assert.deepEqual(modes, [true, false, false])
  assert.deepEqual(await requestNoticeDecision(request, notice, options), decision)
  assert.deepEqual(modes, [true, false, false, true])
})
