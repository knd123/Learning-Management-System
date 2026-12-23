import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { GenerateContentParameters, GenerateContentResponse } from '@google/genai';
import { GeminiAi, type AiUsage, type GeminiClient, type QuizGenInput } from '../server/services/ai.ts';
import { aiCostUsd } from '../server/services/aiPrices.ts';

const FLEX = 'X-Vertex-AI-LLM-Shared-Request-Type';
const quiz: QuizGenInput = { courseTitle: 'Math', subject: 'Math', gradeLevel: 9, month: '2026-12', questionCount: 3, homework: [], sessionTopics: ['Fractions'] };

function setup(connection: string | { project: string }, flexError?: Error & { status?: number }) {
  const calls: GenerateContentParameters[] = [];
  const used: AiUsage[] = [];
  const isFlex = (p: GenerateContentParameters) => (p.config?.httpOptions?.headers as Record<string, string> | undefined)?.[FLEX] === 'flex';
  const client: GeminiClient = {
    models: {
      generateContent: async (params) => {
        calls.push(params);
        if (isFlex(params) && flexError) throw flexError;
        const questions = [0, 1, 2].map((i) => ({ prompt: `Q${i}`, options: ['A', 'B'], answerIndex: 0, explanation: 'x', topic: 'Fractions' }));
        return { text: JSON.stringify({ questions, title: 'T', instructions: 'I' }), usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 1000, trafficType: isFlex(params) ? 'ON_DEMAND_FLEX' : 'ON_DEMAND' } } as unknown as GenerateContentResponse;
      },
    },
  };
  const meter = { check: async () => {}, record: async (u: AiUsage) => void used.push(u), remainingUsd: async () => 1, hold: async () => {} };
  return { ai: new GeminiAi(connection, 'gemini-3.8-flash', { client, meter, liteModel: 'gemini-3.5-flash-lite' }), calls, used, isFlex };
}
const cost = (u: AiUsage) => aiCostUsd(u.model, u.inputTokens, u.outputTokens, u.batch);

describe('AI on the Google Cloud bill', () => {
  it('makes background quizzes at the half-price Flex rate, and counts them at half price', async () => {
    const { ai, calls, used, isFlex } = setup({ project: 'p' });
    assert.equal((await ai.generateQuiz(quiz, { background: true })).length, 3);
    assert.deepEqual([calls.length, isFlex(calls[0])], [1, true]);
    assert.equal(cost(used[0]), aiCostUsd('gemini-3.8-flash', 1000, 1000) / 2);
  });

  it('answers at once, at the standard rate, when a mentor is waiting', async () => {
    const { ai, calls, used, isFlex } = setup({ project: 'p' });
    await ai.generateQuiz(quiz);
    await ai.generateHomework({ ...quiz, recentTopics: [], difficulty: 'standard', estimatedMinutes: 20 });
    assert.deepEqual(calls.map(isFlex), [false, false]);
    assert.ok(used.every((u) => !u.batch));
  });

  it('uses the standard rate when Flex is busy, but doesn’t repeat a request that is wrong', async () => {
    const busy = setup({ project: 'p' }, Object.assign(new Error('Resource exhausted'), { status: 429 }));
    await busy.ai.generateQuiz(quiz, { background: true });
    assert.deepEqual([busy.calls.map(busy.isFlex), busy.used.length, busy.used[0].batch], [[true, false], 1, undefined]);
    const wrong = setup({ project: 'p' }, Object.assign(new Error('Permission denied'), { status: 403 }));
    await assert.rejects(wrong.ai.generateQuiz(quiz, { background: true }), /Permission denied/);
    assert.equal(wrong.calls.length, 1);
  });

  it('never asks for Flex with an API key', async () => {
    const { ai, calls, isFlex } = setup('test-key');
    await ai.generateQuiz(quiz, { background: true });
    assert.deepEqual(calls.map(isFlex), [false]);
  });
});
