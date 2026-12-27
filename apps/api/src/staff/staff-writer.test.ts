/** SMS zaměstnanců čte trenér, takže je píše stejný model jako SMS hráčů (lib/ai-provider.ts, `preferClaude`). */
import { expect, it, vi } from "vitest";

vi.mock("../lib/ai-provider", () => ({
  isAiEnabled: vi.fn(async () => true),
  aiContextFromEnv: vi.fn(async () => ({ provider: "gemini" })),
  generateText: vi.fn(async () => JSON.stringify({ text: "Není zač, trenére." })),
}));

import { generateText } from "../lib/ai-provider";
import type { ClubStaff } from "./staff-member";
import { writeAsStaff } from "./staff-writer";

it("text SMS od zaměstnance píše Claude", async () => {
  const staff = { firstName: "Hana", lastName: "Tichá", gender: "f", role: "maser", roleTitle: "masérka" } as unknown as ClubStaff;
  expect(await writeAsStaff({}, staff, "Odpověz na poděkování.", () => null)).toEqual({ text: "Není zač, trenére.", answered: true });
  expect(vi.mocked(generateText).mock.calls.at(-1)![2]?.preferClaude).toBe(true);
});
