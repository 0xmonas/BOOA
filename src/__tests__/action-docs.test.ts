import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
vi.mock('@/lib/server/agent-card', () => ({ loadAgentCard: vi.fn() }));
import { ACTIONS } from '@/lib/server/actions';

describe('the texts that list the actions', () => {
  it.each(['public/skills/SKILL.md', 'public/skills/references/actions.md', 'public/llms.txt', 'src/app/docs/content.ts'])('%s names every one', (file) => {
    const text = readFileSync(file, 'utf-8');
    expect(ACTIONS.map((a) => a.name).filter((name) => !new RegExp(`\\b${name}\\b`).test(text))).toEqual([]);
  });
});
