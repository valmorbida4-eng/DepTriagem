import {ModelExecutionError, systemOneInstructions} from "./launcher";
import type {ListedModel} from "./models";

// Fontes (conferidas na documentação oficial de cada provedor):
// OpenRouter openrouter.ai/docs/api-reference/overview; Fireworks docs.fireworks.ai/api-reference/post-chatcompletions;
// Groq console.groq.com/docs/api-reference; ZenMux zenmux.ai/docs/api/openai/create-chat-completion.html e
// zenmux.ai/docs/guide/advanced/reasoning.html (reasoning_effort); OpenRouter reasoning.effort em
// openrouter.ai/docs/use-cases/reasoning-tokens; OpenCode Zen opencode.ai/zen/v1/models (responde 200).
export const compatProviders = {
  openrouter: {label: "OpenRouter API", base: "https://openrouter.ai/api/v1", env: "OPENROUTER_API_KEY",
    efforts: ["low", "medium", "high"], jsonSchema: true},
  fireworks: {label: "Fireworks API", base: "https://api.fireworks.ai/inference/v1", env: "FIREWORKS_API_KEY",
    efforts: ["low", "medium", "high"], jsonSchema: false},
  groq: {label: "Groq API", base: "https://api.groq.com/openai/v1", env: "GROQ_API_KEY",
    efforts: ["low", "medium", "high"], jsonSchema: false},
  zenmux: {label: "ZenMux API", base: "https://zenmux.ai/api/v1", env: "ZENMUX_API_KEY",
    efforts: ["low", "medium", "high"], jsonSchema: false},
} as const satisfies Record<string, {label: string; base: string; env: string; efforts: readonly string[]; jsonSchema: boolean}>;
export type CompatProvider = keyof typeof compatProviders;

type ModelChoice = {id: string; effort?: string};
const anthropicBase = "https://api.anthropic.com/v1";
const leakSignal = /insufficient|credit|quota|rate.?limit|billing/i;

async function errorBody(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < 16 * 1024) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.length;
      chunks.push(value);
    }
  } catch { /* Sem corpo legível, vale só o status. */ } finally { await reader.cancel().catch(() => undefined); }
  return Buffer.concat(chunks).toString("utf8", 0, 16 * 1024);
}

const certificateErrors = /^(SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_GET_ISSUER_CERT(_LOCALLY)?|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_[A-Z_]+|ERR_TLS_CERT_ALTNAME_INVALID)$/;

// O corpo do erro só é lido para detectar limite ou saldo; ele nunca entra na mensagem (pode ecoar a chave).
export async function providerJson(url: string, init: RequestInit, seconds: number, label = "API",
  maxBytes = 256 * 1024): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, {...init, redirect: "error", signal: AbortSignal.timeout(seconds * 1000)});
  } catch (error) {
    const name = (error as {name?: string})?.name;
    if (name === "TimeoutError" || name === "AbortError") throw new ModelExecutionError(`A ${label} demorou demais para responder.`);
    const code = (error as {cause?: {code?: unknown}})?.cause?.code;
    if (typeof code === "string" && certificateErrors.test(code)) {
      throw new ModelExecutionError(`A ${label} usa um certificado que o DepTriagem não reconhece (${code}). ` +
        "Um antivírus ou proxy pode estar inspecionando a conexão.");
    }
    throw new Error(`Não foi possível conectar à ${label}${typeof code === "string" && /^[A-Z_]{3,40}$/.test(code) ? ` (${code})` : ""}.`);
  }
  if (!response.ok || !response.body) {
    const status = response.status;
    const body = [401, 402, 403, 429].includes(status) ? "" : await errorBody(response);
    await response.body?.cancel().catch(() => undefined);
    if (status === 401 || status === 403) throw new ModelExecutionError(`A ${label} recusou a chave.`);
    if (status === 402 || status === 429 || leakSignal.test(body)) {
      throw new ModelExecutionError(`A ${label} recusou a consulta por limite de uso ou saldo.`);
    }
    if (init.method !== "POST" && status === 400) {
      throw new Error("A API recusou a consulta ao catálogo. Confira a chave e o acesso aos modelos.");
    }
    if (init.method === "POST" && [400, 404, 422].includes(status)) {
      throw new ModelExecutionError(`A ${label} recusou o modelo ou os parâmetros (HTTP ${status}).`);
    }
    if (init.method === "POST" && status >= 500) throw new ModelExecutionError(`A ${label} está indisponível (HTTP ${status}).`);
    throw new Error("Falha na API do provedor.");
  }
  const stream = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const {value, done} = await stream.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) throw new Error("Resposta muito grande.");
      chunks.push(value);
    }
  } finally { await stream.cancel().catch(() => undefined); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new Error("Resposta inválida do provedor."); }
}

export function post(url: string, headers: Record<string, string>, input: object, seconds: number, label = "API") {
  return providerJson(url, {method: "POST", headers: {"Content-Type": "application/json", ...headers},
    body: JSON.stringify(input)}, seconds, label);
}

export async function compatChat(provider: CompatProvider, key: string, model: ModelChoice, system: string, user: string,
  schema: object, name: string, seconds: number): Promise<string> {
  const config = compatProviders[provider];
  const effort = model.effort && (config.efforts as readonly string[]).includes(model.effort) ? model.effort : undefined;
  const result = await post(config.base + "/chat/completions", {Authorization: "Bearer " + key}, {
    model: model.id, messages: [{role: "system", content: system}, {role: "user", content: user}],
    max_tokens: effort ? 8192 : 1000,
    ...(effort ? (provider === "openrouter" ? {reasoning: {effort}} : {reasoning_effort: effort}) : {}),
    ...(config.jsonSchema ? {response_format: {type: "json_schema", json_schema: {name, strict: true, schema}}} : {}),
  }, seconds, config.label);
  const content = result.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new ModelExecutionError(`A ${config.label} não retornou uma resposta.`);
  return content;
}

// Lista no formato OpenAI: GET <base>/models com data[].id.
export const catalogMaxBytes = 8 * 1024 * 1024;
export async function openAiModels(url: string, key: string, label: string): Promise<ListedModel[]> {
  const response = await providerJson(url, {headers: {Authorization: "Bearer " + key}}, 15, label, catalogMaxBytes);
  if (!Array.isArray(response.data)) throw new Error(`Lista de modelos inválida da ${label}.`);
  return response.data.flatMap((row: {id?: unknown; name?: unknown}) => typeof row?.id === "string"
    ? [{id: row.id, label: typeof row.name === "string" ? row.name : row.id}] : []);
}

export const compatModels = (provider: CompatProvider, key: string) =>
  openAiModels(compatProviders[provider].base + "/models", key, compatProviders[provider].label);

// Esforço em output_config.effort e saída estruturada em output_config.format (API Messages, sem beta).
// Sem o schema, o modelo devolve o JSON entre crases e com justificativa, e o Decisor descarta a resposta.
export async function anthropicChat(key: string, model: ModelChoice, system: string, user: string, seconds: number,
  schema: object): Promise<string> {
  const result = await post(anthropicBase + "/messages", {"x-api-key": key, "anthropic-version": "2023-06-01"}, {
    model: model.id, max_tokens: model.effort ? 8192 : 1000, system, messages: [{role: "user", content: user}],
    output_config: {...(model.effort ? {effort: model.effort} : {}), format: {type: "json_schema", schema}},
  }, seconds, "Anthropic API");
  if (!Array.isArray(result.content)) throw new ModelExecutionError("A Anthropic API não retornou uma resposta.");
  return result.content.filter((block: {type?: string}) => block?.type === "text")
    .map((block: {text?: string}) => block.text).join("");
}

// Decisions API do OpenRouter (openrouter.ai/docs): lista pública de modelos de decisão e POST /decisions.
const decisionsUrl = compatProviders.openrouter.base + "/models?output_modalities=decisions";
let decisionCache: {at: number; models: ListedModel[]} | undefined;
export const resetDecisionModelsCache = () => { decisionCache = undefined; };

export async function openRouterDecisionModels(): Promise<ListedModel[]> {
  if (decisionCache && Date.now() - decisionCache.at < 10 * 60 * 1000) return decisionCache.models;
  let response: any;
  try { response = await providerJson(decisionsUrl, {}, 15, compatProviders.openrouter.label, catalogMaxBytes); } catch { response = undefined; }
  if (!Array.isArray(response?.data)) throw new ModelExecutionError("Não foi possível consultar os modelos de decisão do OpenRouter.");
  const models: ListedModel[] = response.data.flatMap((row: {id?: unknown; name?: unknown}) => typeof row?.id === "string"
    ? [{id: row.id, label: `${typeof row.name === "string" ? row.name : row.id} · decisão`, decision: true}] : []);
  decisionCache = {at: Date.now(), models};
  return models;
}

export async function openRouterDecide(key: string, model: string, state: string, criteria: Record<string, string>,
  seconds: number): Promise<string> {
  const result = await post(compatProviders.openrouter.base + "/decisions", {Authorization: "Bearer " + key}, {
    model, state, questions: {routing: {type: "choice", instructions: systemOneInstructions, criteria}},
  }, seconds, compatProviders.openrouter.label);
  const routing = result?.answers?.routing;
  const probabilities = routing?.probabilities;
  if (routing?.type !== "choice" || typeof routing.choice !== "string" || !probabilities || typeof probabilities !== "object") {
    throw new ModelExecutionError("O modelo de decisão do OpenRouter não devolveu uma escolha.");
  }
  return JSON.stringify({choice: routing.choice, probabilities});
}
