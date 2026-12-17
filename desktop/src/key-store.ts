import {apiProviders, envKeyNames, type Credentials, type Provider} from "./models";
import type {Secrets} from "./handlers";
import {atomicJson, json} from "./system";

export type KeyArea = "analysis" | "decider";
export type KeyState = "saved" | "session" | "env" | "missing";
export const keyAreas: readonly KeyArea[] = ["analysis", "decider"];
type Stored = {version: 1} & Record<KeyArea, Partial<Record<Provider, string>>>;

export function keyArea(value: unknown): KeyArea {
  if (typeof value !== "string" || !keyAreas.includes(value as KeyArea)) throw new Error("Área de chave inválida.");
  return value as KeyArea;
}

/** Chaves por área (análise e Decisor), criptografadas em disco; sem cofre, só na memória do processo. */
export function keyStore(file: string, secrets?: Secrets) {
  const memory: Record<KeyArea, Credentials> = {analysis: {}, decider: {}};
  const protectedStore = () => Boolean(secrets?.available());
  let writing: Promise<unknown> = Promise.resolve();
  const serialize = <T>(operation: () => Promise<T>) => {
    const next = writing.then(operation, operation);
    writing = next.catch(() => undefined);
    return next;
  };
  async function load(strict = false): Promise<Stored> {
    let value: Partial<Stored> | undefined;
    try { value = await json<Partial<Stored>>(file); }
    catch (error) {
      // Só arquivo ausente ou JSON inválido contam como cofre vazio; EBUSY/EPERM/EACCES não podem levar a regravar e apagar chaves.
      if (strict && (error as NodeJS.ErrnoException)?.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    }
    const clean = (area: unknown) => (area && typeof area === "object" && !Array.isArray(area) ? area : {}) as Stored[KeyArea];
    return {version: 1, analysis: clean(value?.analysis), decider: clean(value?.decider)};
  }
  async function keys(area: KeyArea): Promise<Credentials> {
    if (!protectedStore()) return {...memory[area]};
    const stored = (await load())[area];
    const result: Credentials = {};
    for (const provider of apiProviders) {
      const encoded = Object.hasOwn(stored, provider) ? stored[provider] : undefined;
      if (typeof encoded !== "string") continue;
      try {
        const key = secrets!.decrypt(encoded);
        if (key) result[provider] = key;
      } catch { /* entrada de outro usuário ou corrompida: conta como ausente */ }
    }
    return result;
  }
  async function status(area: KeyArea) {
    const present = await keys(area);
    return Object.fromEntries(apiProviders.map(provider => {
      const state: KeyState = present[provider] ? protectedStore() ? "saved" : "session"
        : envKeyNames[provider]?.some(name => process.env[name]) ? "env" : "missing";
      return [provider, state];
    })) as Record<string, KeyState>;
  }
  const validProvider = (provider: Provider) => apiProviders.includes(provider);
  return {
    keys, status,
    save: (area: KeyArea, provider: Provider, key: string) => serialize(async () => {
      if (!validProvider(provider) || typeof key !== "string" || !key || key.length > 4096 || !/^[\x21-\x7e]+$/.test(key)) {
        throw new Error("Credencial inválida.");
      }
      if (!protectedStore()) { memory[area][provider] = key; return; }
      const stored = await load(true);
      stored[area][provider] = secrets!.encrypt(key);
      await atomicJson(file, stored, 0o600);
    }),
    remove: (area: KeyArea, provider: Provider) => serialize(async () => {
      if (!validProvider(provider)) throw new Error("Credencial inválida.");
      delete memory[area][provider];
      const stored = await load(true);
      if (!Object.hasOwn(stored[area], provider)) return;
      delete stored[area][provider];
      await atomicJson(file, stored, 0o600);
    }),
  };
}
