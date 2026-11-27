import type { RegistryClient, RegistryResult } from "../../src/scanner/registry.js";

export interface FakeRegistryClient extends RegistryClient {
  readonly calls: string[];
}

export function createFakeRegistryClient(results: Record<string, RegistryResult | "throw">): FakeRegistryClient {
  const calls: string[] = [];
  return {
    calls,
    async getPackument(name) {
      calls.push(name);
      const result = results[name];
      if (result === undefined || result === "throw") throw new Error(`registry failure for ${name}`);
      return result;
    },
  };
}
