// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/api/app";
import { createStore } from "../src/api/store";
import type { OrderLine } from "../src/api/types";
import { QuantityEditor, type SaveResult } from "../src/ui/QuantityEditor";

it("returns an order by id", async () => {
  const res = await request(createApp()).get("/orders/SO-1001");
  expect(res.status).toBe(200);
  expect(res.body.totalCents).toBe(26000);
});

describe("PATCH /orders/:orderId/lines/:lineId", () => {
  // Sends the request and also returns the store, to check what was changed.
  async function patch(path: string, body?: object, store = createStore()) {
    const req = request(createApp(store)).patch(path);
    const res = await (body === undefined ? req : req.send(body));
    return { res, store };
  }

  async function expectRejected(
    path: string,
    body: object | undefined,
    status: number,
    error: string,
    store = createStore(),
  ) {
    const before = structuredClone(store);
    const { res } = await patch(path, body, store);
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error });
    expect(store).toEqual(before);
  }

  const L1 = "/orders/SO-1001/lines/L1"; // draft order, pack size 6
  const SUBMITTED = "/orders/SO-1002/lines/L1";

  it.each([
    ["unknown order", "/orders/SO-9999/lines/L1"],
    ["unknown line", "/orders/SO-1001/lines/L9"],
    ["line that only exists on another order", "/orders/SO-1002/lines/L2"],
  ])("404 for: %s", async (_name, path) => {
    await expectRejected(path, { quantity: 12 }, 404, "NOT_FOUND");
  });

  it.each(["submitted", "shipped"] as const)("409 when the order is %s", async (status) => {
    const store = createStore();
    store.get("SO-1002")!.status = status;
    await expectRejected(SUBMITTED, { quantity: 4 }, 409, "ORDER_NOT_EDITABLE", store);
  });

  it.each<[string, object | undefined]>([
    ["no body", undefined],
    ["missing", {}],
    ["null", { quantity: null }],
    ["a string", { quantity: "12" }],
    ["a boolean", { quantity: true }],
    ["an array", { quantity: [12] }],
    ["a fraction", { quantity: 12.5 }],
    ["zero", { quantity: 0 }],
    ["negative", { quantity: -6 }],
    ["1000", { quantity: 1000 }],
    ["above 999, even if a pack multiple", { quantity: 1002 }],
  ])("422 INVALID_QUANTITY when quantity is %s", async (_name, body) => {
    await expectRejected(L1, body, 422, "INVALID_QUANTITY");
  });

  it.each([1, 7, 999])("422 NOT_PACK_MULTIPLE for %i with pack size 6", async (quantity) => {
    await expectRejected(L1, { quantity }, 422, "NOT_PACK_MULTIPLE");
  });

  it("uses the pack size of the line being changed", async () => {
    // 12 is a multiple of L1's pack size (6) but not of L2's (10)
    await expectRejected("/orders/SO-1001/lines/L2", { quantity: 12 }, 422, "NOT_PACK_MULTIPLE");
  });

  describe("checks in the order of the spec table", () => {
    it("not found before invalid quantity", async () => {
      await expectRejected("/orders/SO-9999/lines/L1", { quantity: "x" }, 404, "NOT_FOUND");
    });

    it("not found before not editable", async () => {
      await expectRejected("/orders/SO-1002/lines/L9", { quantity: 4 }, 404, "NOT_FOUND");
    });

    it("not editable before invalid quantity", async () => {
      await expectRejected(SUBMITTED, { quantity: "x" }, 409, "ORDER_NOT_EDITABLE");
    });

    it("not editable before pack multiple", async () => {
      await expectRejected(SUBMITTED, { quantity: 5 }, 409, "ORDER_NOT_EDITABLE");
    });
    // "invalid before pack multiple": 12.5 and 1000 (INVALID_QUANTITY cases) are not multiples of 6
  });

  it("200 returns the whole updated order, recalculates the total and saves it", async () => {
    const expected = structuredClone(createStore().get("SO-1001")!);
    expected.lines[0]!.quantity = 18;
    expected.totalCents = 18 * 1500 + 20 * 400;

    const { res, store } = await patch(L1, { quantity: 18 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(expected);
    expect(store.get("SO-1001")).toEqual(expected);
  });

  it.each([1, 999])("200 at the range limit %i", async (quantity) => {
    const store = createStore();
    store.get("SO-1001")!.lines[0]!.packSize = 1;
    const { res } = await patch(L1, { quantity }, store);
    expect(res.status).toBe(200);
    expect(res.body.lines[0].quantity).toBe(quantity);
    expect(res.body.totalCents).toBe(quantity * 1500 + 20 * 400);
  });
});

describe("QuantityEditor", () => {
  afterEach(cleanup);

  const line: OrderLine = createStore().get("SO-1001")!.lines[0]!;
  const saved: SaveResult = { ok: true, line };

  function setup(
    onSave = vi.fn<(quantity: number) => Promise<SaveResult>>().mockResolvedValue(saved),
    editedLine = line,
  ) {
    render(createElement(QuantityEditor, { line: editedLine, onSave }));
    const input = screen.getByLabelText<HTMLInputElement>("Quantity");
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
    const type = (value: string) => fireEvent.change(input, { target: { value } });
    const save = () => fireEvent.click(button);
    return { onSave, input, button, type, save };
  }

  const text = (role: "alert" | "status") => screen.queryByRole(role)?.textContent ?? "";

  it("shows a number input with the current quantity and an enabled Save button", () => {
    const { input, button } = setup();
    expect(input.type).toBe("number");
    expect(input.value).toBe("12");
    expect(button.disabled).toBe(false);
  });

  it("calls onSave once with the typed quantity as a number", async () => {
    const { onSave, type, save } = setup();
    type("18");
    save();
    await waitFor(() => expect(text("status")).toBe("Saved"));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(18);
  });

  it("disables Save until onSave has finished, so it cannot be sent twice", async () => {
    let finish!: (result: SaveResult) => void;
    const pending = new Promise<SaveResult>((resolve) => (finish = resolve));
    const { onSave, button, save } = setup(vi.fn().mockReturnValue(pending));

    save();
    expect(button.disabled).toBe(true);
    save();
    expect(onSave).toHaveBeenCalledTimes(1);

    finish(saved);
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it.each([
    ["INVALID_QUANTITY", "Enter a whole number from 1 to 999."],
    ["NOT_PACK_MULTIPLE", "Quantity must be a multiple of 6."],
    ["ORDER_NOT_EDITABLE", "This order can no longer be changed."],
    ["NOT_FOUND", "Something went wrong. Please try again."],
    ["SOMETHING_NEW", "Something went wrong. Please try again."],
  ])("shows the message for %s", async (error, message) => {
    const { button, save } = setup(vi.fn().mockResolvedValue({ ok: false, error }));
    save();
    await waitFor(() => expect(text("alert")).toBe(message));
    expect(text("status")).not.toContain("Saved");
    expect(button.disabled).toBe(false);
  });

  it("uses the line's own pack size in the message", async () => {
    const onSave = vi.fn().mockResolvedValue({ ok: false, error: "NOT_PACK_MULTIPLE" });
    const { save } = setup(onSave, { ...line, packSize: 10 });
    save();
    await waitFor(() => expect(text("alert")).toBe("Quantity must be a multiple of 10."));
  });

  it("shows Saved and removes an earlier error after a successful save", async () => {
    const onSave = vi
      .fn<(quantity: number) => Promise<SaveResult>>()
      .mockResolvedValueOnce({ ok: false, error: "INVALID_QUANTITY" })
      .mockResolvedValueOnce(saved);
    const { type, save } = setup(onSave);

    type("0");
    save();
    await waitFor(() => expect(text("alert")).not.toBe(""));

    type("18");
    save();
    await waitFor(() => expect(text("status")).toBe("Saved"));
    expect(text("alert")).toBe("");
  });
});
