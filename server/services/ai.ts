import { reportNarrative } from './reportText.ts';
import { GoogleGenAI, ThinkingLevel, TrafficType, Type, type BatchJob, type CreateBatchJobParameters, type GenerateContentParameters, type GenerateContentResponse, type GetBatchJobParameters, type InlinedRequest, type Schema } from '@google/genai';
import { aiCostUsd } from './aiPrices.ts';
import type { QuizQuestion, ReportMetrics, ReportNarrative } from '../../shared/types.ts';

export class AiUnavailableError extends Error {
  constructor(message = 'AI features are not configured. Set GEMINI_PROJECT (Google Cloud billing) or GEMINI_API_KEY to enable them.') {
    super(message);
  }
}

export interface QuizGenInput {
  courseTitle: string;
  subject: string;
  gradeLevel: number;
  month: string;
  questionCount: number;
  homework: Array<{ title: string; instructions: string }>;
  sessionTopics: string[];
  curriculum?: string;
}

export interface HomeworkGenInput {
  courseTitle: string;
  subject: string;
  gradeLevel: number;
  curriculum?: string;
  recentTopics: string[];
  /** What the homework practises and what the student should be able to do afterwards. */
  topic?: string;
  learningGoal?: string;
  /** What was covered in the class this homework follows. */
  classTopics?: string;
  focus?: string;
  difficulty: 'easier' | 'standard' | 'challenging';
  estimatedMinutes: number;
}

export interface ReportGenInput {
  studentFirstName: string;
  grade?: number;
  monthLabel: string;
  metrics: ReportMetrics;
  organizationName: string;
}

export type GeneratedQuestion = Omit<QuizQuestion, 'id'>;

/** Tokens one AI request used (output includes thinking), for the monthly AI allowance. */
export interface AiUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Made through Batch mode or at the Flex rate, at half price. */
  batch?: boolean;
}

/** Keeps AI spending within the monthly allowance: checked before each request, told what each one used. */
export interface AiMeter {
  /** Throws AiUnavailableError when this month's allowance is used up. */
  check(): Promise<void>;
  record(usage: AiUsage): Promise<void>;
  /** US$ left in this month's allowance. */
  remainingUsd(): Promise<number>;
  /** Counts an amount against the allowance without a request (negative gives it back): a batch's worst case is held until its results arrive. */
  hold(usd: number): Promise<void>;
}

/** The part of the Gemini client the platform uses (a stand-in in tests). */
export interface GeminiClient {
  models: { generateContent(params: GenerateContentParameters): Promise<GenerateContentResponse> };
  batches?: {
    create(params: CreateBatchJobParameters): Promise<BatchJob>;
    get(params: GetBatchJobParameters): Promise<BatchJob>;
    cancel?(params: { name: string }): Promise<void>;
  };
}

/** A batch of monthly quizzes sent to Gemini's Batch mode. */
export interface QuizBatch {
  name: string;
  /** How many of the inputs were sent, in order (the rest didn't fit in this month's AI allowance). */
  accepted: number;
  /** US$ held against the allowance until the results arrive. */
  heldUsd: number;
}

export type QuizBatchResult =
  | { state: 'running' }
  | { state: 'failed'; message: string }
  /** In the order sent: the questions, or why that quiz couldn't be used. */
  | { state: 'done'; results: Array<GeneratedQuestion[] | Error> };

export interface AiService {
  readonly enabled: boolean;
  /** `background`: nobody is waiting for it, so it may take longer at half price. */
  generateQuiz(input: QuizGenInput, opts?: { background?: boolean }): Promise<GeneratedQuestion[]>;
  generateHomework(input: HomeworkGenInput): Promise<{ title: string; instructions: string }>;
  writeReport(input: ReportGenInput): Promise<ReportNarrative>;
  outlineCurriculumPdf(pdf: Buffer, title: string): Promise<string>;
  /**
   * Optional: the monthly quizzes at half price through Gemini's Batch mode (results within 24 hours).
   * Without it the monthly run makes each quiz at once, at the standard price.
   */
  readonly batchQuizzes?: boolean;
  submitQuizBatch?(inputs: QuizGenInput[], displayName: string): Promise<QuizBatch>;
  quizBatchResults?(batch: QuizBatch, questionCounts: number[]): Promise<QuizBatchResult>;
  cancelQuizBatch?(batch: QuizBatch): Promise<void>;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function validateQuestions(raw: unknown, expected: number): GeneratedQuestion[] {
  const list = Array.isArray(raw) ? raw : (raw as { questions?: unknown[] })?.questions;
  if (!Array.isArray(list)) throw new Error('AI response did not contain questions.');
  const out: GeneratedQuestion[] = [];
  for (const q of list) {
    const item = q as Partial<GeneratedQuestion>;
    const options = Array.isArray(item.options) ? item.options.map((o) => String(o).trim()).filter(Boolean) : [];
    const answerIndex = Number(item.answerIndex);
    if (!item.prompt || options.length < 2 || options.length > 6) continue;
    if (!Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= options.length) continue;
    if (new Set(options).size !== options.length) continue;
    out.push({
      prompt: String(item.prompt).trim(),
      options,
      answerIndex,
      explanation: String(item.explanation || '').trim(),
      topic: String(item.topic || 'General').trim() || 'General',
    });
  }
  if (out.length < Math.min(3, expected)) throw new Error('AI response did not contain enough valid questions.');
  return out.slice(0, expected);
}

/** Deterministic parent-report text built only from the numbers; used without AI or if AI fails. */
export function templateNarrative(input: ReportGenInput): ReportNarrative {
  return reportNarrative(input.metrics, input.studentFirstName, input.monthLabel);
}

const questionSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          prompt: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          answerIndex: { type: Type.INTEGER },
          explanation: { type: Type.STRING },
          topic: { type: Type.STRING },
        },
        required: ['prompt', 'options', 'answerIndex', 'explanation', 'topic'],
        propertyOrdering: ['topic', 'prompt', 'options', 'answerIndex', 'explanation'],
      },
    },
  },
  required: ['questions'],
};

const homeworkSchema: Schema = {
  type: Type.OBJECT,
  properties: { title: { type: Type.STRING }, instructions: { type: Type.STRING } },
  required: ['title', 'instructions'],
};

const narrativeSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
    focusAreas: { type: Type.ARRAY, items: { type: Type.STRING } },
    recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['summary', 'strengths', 'focusAreas', 'recommendations'],
};

/** The monthly quiz prompt, for instant and batched quizzes alike. */
function quizPrompt(input: QuizGenInput): { prompt: string; system: string } {
  const homework = input.homework
    .map((h, i) => `Homework ${i + 1}: ${h.title}\n${clip(h.instructions, 1500)}`)
    .join('\n\n');
  const prompt = `Create a monthly progress quiz for the class "${input.courseTitle}" (${input.subject}, grade ${input.gradeLevel}) covering ${input.month}.

The quiz must assess the skills practised in this month's homework:
${homework || '(no homework was assigned this month)'}

Topics covered in class this month: ${input.sessionTopics.length ? input.sessionTopics.join('; ') : '(not recorded)'}

${input.curriculum ? `Class curriculum for context (use it to pick the right level and terminology, but focus on what was taught this month):\n${clip(input.curriculum, 6000)}` : ''}

Write exactly ${input.questionCount} multiple-choice questions with 4 options each and one correct answer (answerIndex is 0-based).
This is a monthly assessment taken under exam conditions in 30 minutes, without notes or help:
- Make it slightly MORE challenging than the homework: ask students to apply what they practised to new situations, combine steps, or reason about why — avoid pure recall or copying a homework item.
- Every question must still be answerable in about 3 minutes by a well-prepared grade ${input.gradeLevel} student, with language suited to that grade.
- Use plausible distractors based on common mistakes; vary which option is correct.
- "topic" is a short skill label (2-4 words) reused across related questions, so results can be grouped by skill.
- "explanation" is one or two friendly sentences shown to the student after they submit.`;
  return { prompt, system: 'You are an experienced K-12 teacher who writes clear, accurate, age-appropriate assessment questions that test understanding and application, not memorisation.' };
}

/**
 * How a request is made. Quizzes (answer keys must be right) use the main model with some thinking;
 * report wording and homework drafts use the cheaper Flash-Lite model with little thinking (thinking
 * is billed as output).
 */
type Task = { lite: boolean; thinking?: ThinkingLevel };
const QUIZ: Task = { lite: false, thinking: ThinkingLevel.MEDIUM };
const WRITING: Task = { lite: true, thinking: ThinkingLevel.LOW };
const READING: Task = { lite: true, thinking: ThinkingLevel.LOW };
/** The most a quiz may write, thinking included: bounds what each one can cost. */
export const QUIZ_MAX_OUTPUT_TOKENS = 12_000;

/** Google Cloud's Flex rate: half price, for requests that can wait for spare capacity. */
const FLEX_HEADERS = { 'X-Vertex-AI-LLM-Request-Type': 'shared', 'X-Vertex-AI-LLM-Shared-Request-Type': 'flex' };
/** How long a Flex request may wait before it is made at the standard rate instead. */
const FLEX_TIMEOUT_MS = 120_000;
const isBusy = (err: unknown) => {
  const e = err as { status?: number; name?: string; message?: string };
  return [408, 429, 499, 500, 503, 504].includes(e?.status || 0) || /abort|timeout|timed out|fetch failed/i.test(`${e?.name} ${e?.message}`);
};

/** An API key (billed to its AI Studio project) or a Google Cloud project (on its monthly bill, signed in as the server's own service account). */
export type AiConnection = string | { project: string };

function connect(to: AiConnection): GeminiClient {
  if (typeof to === 'string') return new GoogleGenAI({ apiKey: to });
  // Google Cloud's Batch mode needs a storage bucket; background quizzes use the Flex rate, which costs the same.
  const { models } = new GoogleGenAI({ vertexai: true, project: to.project, location: 'global' });
  return { models };
}

export class GeminiAi implements AiService {
  readonly enabled = true;
  private readonly client: GeminiClient;
  private readonly meter?: AiMeter;
  private readonly liteModel: string;
  private readonly flex: boolean;
  readonly batchQuizzes: boolean;

  constructor(
    connection: AiConnection,
    private readonly model: string,
    opts: { meter?: AiMeter; client?: GeminiClient; liteModel?: string } = {},
  ) {
    this.client = opts.client || connect(connection);
    this.flex = typeof connection !== 'string';
    this.batchQuizzes = Boolean(this.client.batches);
    this.meter = opts.meter;
    this.liteModel = opts.liteModel || model;
  }

  /**
   * Every request goes through here: refused when the month's AI allowance is used up, and what it
   * used is recorded. A model that doesn't take the thinking setting is asked again without it.
   */
  private async generate(params: Omit<GenerateContentParameters, 'model'>, task: Task, background = false): Promise<GenerateContentResponse> {
    await this.meter?.check();
    if (background && this.flex) {
      const config = { ...params.config, httpOptions: { headers: FLEX_HEADERS, timeout: FLEX_TIMEOUT_MS } };
      try {
        return await this.request({ ...params, config }, task);
      } catch (err) {
        if (!isBusy(err)) throw err;
        console.warn('[ai] no room at the Flex rate; asking at the standard rate:', err instanceof Error ? err.message.slice(0, 200) : err);
      }
    }
    return this.request(params, task);
  }

  private async request(params: Omit<GenerateContentParameters, 'model'>, task: Task): Promise<GenerateContentResponse> {
    const model = task.lite ? this.liteModel : this.model;
    const thinking = task.thinking && /^gemini-([3-9]|flash|pro)/.test(model) ? { thinkingConfig: { thinkingLevel: task.thinking } } : {};
    let response: GenerateContentResponse;
    try {
      response = await this.client.models.generateContent({ ...params, model, config: { ...params.config, ...thinking } });
    } catch (err) {
      if (!thinking.thinkingConfig || !/thinking/i.test(err instanceof Error ? err.message : String(err))) throw err;
      response = await this.client.models.generateContent({ ...params, model });
    }
    const u = response.usageMetadata;
    await this.meter?.record({
      model,
      inputTokens: u?.promptTokenCount || 0,
      outputTokens: (u?.candidatesTokenCount || 0) + (u?.thoughtsTokenCount || 0),
      ...(u?.trafficType === TrafficType.ON_DEMAND_FLEX ? { batch: true } : {}),
    });
    return response;
  }

  private async json<T>(prompt: string, schema: Schema, system: string, task: Task, background = false): Promise<T> {
    const response = await this.generate(
      {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: { systemInstruction: system, responseMimeType: 'application/json', responseSchema: schema, temperature: 0.4, ...(task === QUIZ ? { maxOutputTokens: QUIZ_MAX_OUTPUT_TOKENS } : {}) },
      },
      task,
      background,
    );
    const text = response.text;
    if (!text) throw new Error('The AI returned an empty response.');
    return JSON.parse(text) as T;
  }

  async generateQuiz(input: QuizGenInput, opts: { background?: boolean } = {}): Promise<GeneratedQuestion[]> {
    const { prompt, system } = quizPrompt(input);
    const raw = await this.json<unknown>(prompt, questionSchema, system, QUIZ, opts.background);
    return validateQuestions(raw, input.questionCount);
  }

  private quizRequest(input: QuizGenInput): InlinedRequest {
    const { prompt, system } = quizPrompt(input);
    return {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        systemInstruction: system,
        responseMimeType: 'application/json',
        responseSchema: questionSchema,
        temperature: 0.4,
        maxOutputTokens: QUIZ_MAX_OUTPUT_TOKENS,
        ...(QUIZ.thinking && /^gemini-([3-9]|flash|pro)/.test(this.model) ? { thinkingConfig: { thinkingLevel: QUIZ.thinking } } : {}),
      },
    };
  }

  async submitQuizBatch(inputs: QuizGenInput[], displayName: string): Promise<QuizBatch> {
    if (!this.client.batches) throw new AiUnavailableError('Batch mode is not available.');
    await this.meter?.check();
    const remaining = this.meter ? await this.meter.remainingUsd() : Infinity;
    // Each quiz is held at its worst case: its prompt (about 1 token per 3 characters) and the most it may write.
    const requests: InlinedRequest[] = [];
    let held = 0;
    for (const input of inputs) {
      const request = this.quizRequest(input);
      const worst = aiCostUsd(this.model, Math.ceil(JSON.stringify(request).length / 3), QUIZ_MAX_OUTPUT_TOKENS, true);
      if (held + worst > remaining) break;
      requests.push(request);
      held += worst;
    }
    if (!requests.length) return { name: '', accepted: 0, heldUsd: 0 };
    const job = await this.client.batches.create({ model: this.model, src: requests, config: { displayName } });
    if (!job.name) throw new Error('Gemini did not return a batch name.');
    await this.meter?.hold(held);
    return { name: job.name, accepted: requests.length, heldUsd: held };
  }

  async quizBatchResults(batch: QuizBatch, questionCounts: number[]): Promise<QuizBatchResult> {
    if (!this.client.batches) throw new AiUnavailableError('Batch mode is not available.');
    const job = await this.client.batches.get({ name: batch.name });
    const state = String(job.state || '');
    if (/(FAILED|CANCELLED|EXPIRED)$/.test(state)) {
      await this.meter?.hold(-batch.heldUsd);
      return { state: 'failed', message: job.error?.message || state };
    }
    if (!/SUCCEEDED$/.test(state)) return { state: 'running' };
    const responses = job.dest?.inlinedResponses || [];
    const results: Array<GeneratedQuestion[] | Error> = [];
    for (let i = 0; i < questionCounts.length; i++) {
      const item = responses[i];
      const u = item?.response?.usageMetadata;
      if (u) await this.meter?.record({ model: this.model, inputTokens: u.promptTokenCount || 0, outputTokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0), batch: true });
      try {
        if (!item?.response) throw new Error(item?.error?.message || 'No answer for this quiz.');
        const text = (item.response.candidates?.[0]?.content?.parts || []).map((part) => part.text || '').join('');
        if (!text) throw new Error('The AI returned an empty response.');
        results.push(validateQuestions(JSON.parse(text), questionCounts[i]));
      } catch (err) {
        results.push(err instanceof Error ? err : new Error(String(err)));
      }
    }
    await this.meter?.hold(-batch.heldUsd);
    return { state: 'done', results };
  }

  async cancelQuizBatch(batch: QuizBatch): Promise<void> {
    await this.client.batches?.cancel?.({ name: batch.name }).catch(() => undefined);
    await this.meter?.hold(-batch.heldUsd);
  }

  async generateHomework(input: HomeworkGenInput): Promise<{ title: string; instructions: string }> {
    const prompt = `Draft a homework assignment for "${input.courseTitle}" (${input.subject}, grade ${input.gradeLevel}).
${input.topic ? `Homework topic: ${input.topic}` : ''}
${input.learningGoal ? `Learning goal (the student should be able to): ${input.learningGoal}` : ''}
${input.classTopics ? `Covered in today's class: ${input.classTopics}` : ''}
Recent class topics: ${input.recentTopics.length ? input.recentTopics.join('; ') : '(none recorded)'}
${input.focus ? `Mentor's focus request: ${input.focus}` : ''}
Difficulty: ${input.difficulty}. Target time: about ${input.estimatedMinutes} minutes.
${input.curriculum ? `Curriculum:\n${clip(input.curriculum, 6000)}` : ''}

Write student-facing instructions in plain text: a one-line goal, then numbered tasks or questions, then what to submit.
Use simple language appropriate for grade ${input.gradeLevel}. Do not include answers.`;
    const out = await this.json<{ title: string; instructions: string }>(prompt, homeworkSchema, 'You are a supportive mentor who designs focused, age-appropriate homework.', WRITING);
    if (!out.title || !out.instructions) throw new Error('The AI response was incomplete.');
    return { title: out.title.trim(), instructions: out.instructions.trim() };
  }

  async writeReport(input: ReportGenInput): Promise<ReportNarrative> {
    const prompt = `Write a monthly progress report for the parents of ${input.studentFirstName}${input.grade ? ` (grade ${input.grade})` : ''} for ${input.monthLabel}.

Use ONLY the data below. Do not invent scores, topics or events. If data is missing, say so gently.
DATA:
${JSON.stringify(input.metrics, null, 2)}

Guidelines:
- "summary": 3-5 warm, specific sentences for parents, mentioning attendance, homework and quiz results with the actual numbers, and (when "engagement" has any available) how many class recordings, slides and worksheets the student opened.
- "strengths": 2-3 bullet points grounded in the data (e.g. topics scored >= 80%).
- "focusAreas": 1-3 bullet points on topics or habits that need work (e.g. topics < 60%, missed or late homework, low homework grades). Name the real concern with its number; never write only general encouragement.
- "recommendations": 2-3 practical things parents can do at home this month, chosen for this student's own results and topics. Homework can be handed in online or brought done to the next class.
- Address the parents, refer to the student by first name, keep it encouraging and professional.`;
    const out = await this.json<ReportNarrative>(prompt, narrativeSchema, `You write clear, kind and accurate progress reports for ${input.organizationName}, a K-12 tutoring company.`, WRITING);
    if (!out.summary) throw new Error('The AI response was incomplete.');
    return {
      summary: out.summary.trim(),
      strengths: (out.strengths || []).slice(0, 4),
      focusAreas: (out.focusAreas || []).slice(0, 4),
      recommendations: (out.recommendations || []).slice(0, 4),
    };
  }

  async outlineCurriculumPdf(pdf: Buffer, title: string): Promise<string> {
    const response = await this.generate(
      {
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: 'application/pdf', data: pdf.toString('base64') } },
              { text: `This PDF is the curriculum "${title}". Produce a faithful plain-text outline: units/weeks in order, the topics and skills in each, and any learning objectives. Do not add content that is not in the document.` },
            ],
          },
        ],
      },
      READING,
    );
    const text = response.text?.trim();
    if (!text) throw new Error('Could not read the curriculum PDF.');
    return text;
  }
}

/** Used when no AI key is configured: reports fall back to templates, generation features are disabled. */
export class DisabledAi implements AiService {
  readonly enabled = false;
  async generateQuiz(): Promise<GeneratedQuestion[]> {
    throw new AiUnavailableError();
  }
  async generateHomework(): Promise<{ title: string; instructions: string }> {
    throw new AiUnavailableError();
  }
  async writeReport(input: ReportGenInput): Promise<ReportNarrative> {
    return templateNarrative(input);
  }
  async outlineCurriculumPdf(): Promise<string> {
    throw new AiUnavailableError();
  }
}
