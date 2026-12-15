import { describe, expect, it, vi } from "vitest";
import { isPlainItem, splitQuantity } from "@/shared/quick-add";
import { completeJson, LlmError, stripReasoning } from "@/server/llm";
import { jsonSchemaFor, normalise, parseQuickAdd, systemPrompt, type ModelOutput } from "@/server/quick-add/parse";
import type { Member } from "@/shared/sync/types";
import { z } from "zod";

const jsonSchemaParse = z.object({ groceries: z.array(z.unknown()) });

const members: Member[] = [
  { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Amal", colour: null },
  { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Bilal", colour: null },
];
const config = { baseUrl: "https://llm.test/v1", apiKey: "k", model: "test-model" };

describe("plain items skip the model", () => {
  it.each(["milk", "Milk", "baby wipes", "2 milk", "milk x2", "500g mince", "free range eggs", "tim tams"])(
    "%s is one item",
    (text) => expect(isPlainItem(text)).toBe(true),
  );

  it.each([
    "milk, eggs",
    "milk and eggs",
    "dentist Friday 2pm",
    "call plumber",
    "pick up dry cleaning",
    "bins tomorrow",
    "swim at 4",
    "school trip 12/3",
    "buy milk",
    "",
    "a very long sentence that keeps going and going on",
  ])("%s goes to the model", (text) => expect(isPlainItem(text)).toBe(false));

  it("splits quantities", () => {
    expect(splitQuantity("2 milk")).toEqual({ name: "milk", quantity: "2" });
    expect(splitQuantity("milk x2")).toEqual({ name: "milk", quantity: "x2" });
    expect(splitQuantity("3x avocado")).toEqual({ name: "avocado", quantity: "3x" });
    expect(splitQuantity("500 g mince")).toEqual({ name: "mince", quantity: "500g" });
    expect(splitQuantity("2 x milk")).toEqual({ name: "milk", quantity: "2x" });
    expect(splitQuantity("Almond milk 1L")).toEqual({ name: "Almond milk", quantity: "1L" });
    expect(splitQuantity("2 bags of rice")).toEqual({ name: "rice", quantity: "2 bags" });
    expect(splitQuantity("2 loaves bread")).toEqual({ name: "bread", quantity: "2 loaves" });
    expect(splitQuantity("eggs")).toEqual({ name: "eggs", quantity: null });
  });
});

describe("normalising the model's answer", () => {
  const output: ModelOutput = {
    groceries: [
      { name: " Milk ", quantity: null, note: null },
      { name: "Eggs", quantity: "12", note: "free range" },
      { name: "  ", quantity: null, note: null },
    ],
    tasks: [
      { title: "Call plumber", owner: null, due_date: "2026-12-18", due_time: "15:00" },
      { title: "Renew rego", owner: "bilal", due_date: "2026-12-20", due_time: "9:30" },
      { title: "Time only", owner: null, due_date: null, due_time: "10:00" },
      { title: "Bad time", owner: null, due_date: "2026-12-21", due_time: "25:00" },
      { title: "Bad date", owner: "Someone else", due_date: "2026-02-30", due_time: "14:00" },
    ],
    events: [
      { title: "Dentist", date: "2026-12-18", start_time: "14:00", end_time: null, location: null },
      { title: "School gala", date: "2026-12-19", start_time: null, end_time: null, location: "School hall" },
      { title: "Broken", date: "Friday", start_time: "14:00", end_time: null, location: null },
      { title: "Backwards", date: "2026-12-18", start_time: "15:00", end_time: "14:00", location: null },
    ],
  };
  const result = normalise(output, members, "milk, eggs, dentist Friday 2pm");

  it("keeps groceries, trims them and drops blanks", () => {
    expect(result.groceries).toEqual([
      { name: "Milk", quantity: null, note: null },
      { name: "Eggs", quantity: "12", note: "free range" },
    ]);
  });

  it("maps owners to people and defaults to both", () => {
    expect(result.tasks.map((t) => t.owner)).toEqual(["both", members[1].id, "both", "both", "both"]);
    expect(result.tasks[4].dueOn).toBeNull();
  });

  it("keeps a task's time only with a valid date and time, padded to HH:MM", () => {
    expect(result.tasks.map((t) => [t.title, t.dueOn, t.dueAt])).toEqual([
      ["Call plumber", "2026-12-18", "15:00"],
      ["Renew rego", "2026-12-20", "09:30"],
      ["Time only", null, null],
      ["Bad time", "2026-12-21", null],
      ["Bad date", null, null],
    ]);
  });

  it("asks the model for task times in Auckland time", () => {
    const prompt = systemPrompt(Date.UTC(2026, 11, 14, 0), members, null);
    expect(prompt).toContain("call plumber Friday 3pm");
    expect(prompt).toContain("due_time");
    const schema = JSON.stringify(jsonSchemaFor(members));
    expect(schema).toContain("due_time");
  });

  it("turns event times into Auckland instants and drops bad dates", () => {
    expect(result.events.map((e) => e.title)).toEqual(["Dentist", "School gala", "Backwards"]);
    expect(result.events[0]).toMatchObject({
      startsAt: "2026-12-18T01:00:00.000Z",
      endsAt: "2026-12-18T02:00:00.000Z",
      allDay: false,
    });
    expect(result.events[1]).toMatchObject({ allDay: true, location: "School hall" });
    expect(result.events[2].endsAt).toBe("2026-12-18T03:00:00.000Z");
  });
});

describe("the model module", () => {
  const reply = (content: string, status = 200) =>
    vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status }),
    );

  it("sends a strict JSON schema to the configured base URL and model", async () => {
    const out: ModelOutput = { groceries: [{ name: "Milk", quantity: null, note: null }], tasks: [], events: [] };
    const fetchImpl = reply(JSON.stringify(out));
    const result = await parseQuickAdd("milk, eggs", members, "Amal", Date.now(), config, fetchImpl);
    expect(result.groceries[0].name).toBe("Milk");

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://llm.test/v1/chat/completions");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("test-model");
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.messages[1]).toEqual({ role: "user", content: "milk, eggs" });
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer k");
  });

  it("ignores a reasoning block before the JSON", () => {
    expect(stripReasoning('<think>hmm</think>\n{"a":1}')).toBe('{"a":1}');
  });

  it("rejects output that is not JSON or does not match", async () => {
    const run = (content: string) =>
      completeJson(
        { system: "s", user: "u", schemaName: "x", jsonSchema: {}, parse: jsonSchemaParse },
        config,
        reply(content),
      );
    await expect(run("not json")).rejects.toBeInstanceOf(LlmError);
    await expect(run('{"groceries": 3}')).rejects.toMatchObject({ reason: "bad_output" });
  });

  it("reports an HTTP failure without the body", async () => {
    const run = completeJson(
      { system: "s", user: "u", schemaName: "x", jsonSchema: {}, parse: jsonSchemaParse },
      config,
      reply("{}", 500),
    );
    await expect(run).rejects.toMatchObject({ reason: "http", message: "model returned 500" });
  });

  it("puts the date, the people and the speaker in the prompt", () => {
    const prompt = systemPrompt(Date.parse("2026-12-13T00:30:00Z"), members, "Amal");
    expect(prompt).toContain("Sunday 13 December 2026");
    expect(prompt).toContain("Amal and Bilal");
    expect(prompt).toContain('"I", "me" and "my" mean Amal');
  });

  it("offers the household's names as task owners", () => {
    const schema = jsonSchemaFor(members) as { properties: { tasks: { items: { properties: { owner: { enum: unknown[] } } } } } };
    expect(schema.properties.tasks.items.properties.owner.enum).toEqual(["Amal", "Bilal", "both", null]);
  });
});
