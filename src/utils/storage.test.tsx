// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadValue, useStoredState } from "./storage";

beforeEach(() => { localStorage.clear(); });

describe("loadValue", () => {
    it("returns the default when nothing is stored", () => {
        expect(loadValue("k", 7)).toBe(7);
    });

    it("returns the stored value parsed from JSON", () => {
        localStorage.setItem("k", JSON.stringify({ a: [1, 2] }));
        expect(loadValue("k", { a: [] as number[] })).toEqual({ a: [1, 2] });
    });

    it("keeps falsy stored values rather than falling back to the default", () => {
        localStorage.setItem("zero", "0");
        localStorage.setItem("no", "false");
        expect(loadValue("zero", 5)).toBe(0);
        expect(loadValue("no", true)).toBe(false);
    });

    it("falls back to the default when the stored JSON is corrupt", () => {
        localStorage.setItem("k", "{not json");
        expect(loadValue("k", 3)).toBe(3);
    });

    it("returns the default when reading storage is blocked", () => {
        vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
        expect(loadValue("k", 3)).toBe(3);
    });
});

describe("useStoredState", () => {
    it("saves the default, then every change, and starts from the saved value", () => {
        const { result, unmount } = renderHook(() => useStoredState("k", 1));
        expect(localStorage.getItem("k")).toBe("1");
        act(() => { result.current[1](value => value + 1); });
        expect(result.current[0]).toBe(2);
        expect(localStorage.getItem("k")).toBe("2");
        unmount();
        expect(renderHook(() => useStoredState("k", 1)).result.current[0]).toBe(2);
    });

    it("still holds the value when it cannot be saved", () => {
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
        const { result } = renderHook(() => useStoredState("k", 1));
        act(() => { result.current[1](5); });
        expect(result.current[0]).toBe(5);
    });
});
