export const deepseekBase = 'https://api.deepseek.com';
export const openaiBase = 'https://api.openai.com/v1';
export function defaultModel(base: string) {
  return base === deepseekBase ? 'deepseek-flash' : '';
}
export interface PublicStatus {
  mode: 'public';
  scope: string;
  market: boolean;
  ai: boolean;
  base: string;
  model: string;
  bases: string[];
  expires: number | null;
}
export type AccessStatus = {mode: 'local'} | PublicStatus;
export interface KeyChange {
  marketKey?: string | null;
  aiKey?: string | null;
  base?: string;
  model?: string;
}
