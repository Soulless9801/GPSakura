import { beforeEach, describe, expect, it, vi } from "vitest";

import { observeElementSize } from "./resize";

describe("observeElementSize", () => {
    let page: EventTarget;
    beforeEach(() => {
        page = new EventTarget();
        vi.stubGlobal("window", page);
    });

    it("reports a new size of the element and disconnects on cleanup", () => {
        const observe = vi.fn();
        const disconnect = vi.fn();
        let notify: (() => void) | undefined;
        class Observer {
            constructor(callback: () => void) { notify = callback; }
            observe = observe;
            disconnect = disconnect;
        }
        vi.stubGlobal("ResizeObserver", Observer);
        const element = {} as Element;
        const resize = vi.fn();
        const stop = observeElementSize(element, resize);
        expect(observe).toHaveBeenCalledWith(element);
        notify?.();
        expect(resize).toHaveBeenCalledOnce();
        stop();
        expect(disconnect).toHaveBeenCalledOnce();
    });

    it("reports a window resize until cleanup, also where elements cannot be observed", () => {
        vi.stubGlobal("ResizeObserver", undefined);
        const resize = vi.fn();
        const stop = observeElementSize({} as Element, resize);
        page.dispatchEvent(new Event("resize"));
        expect(resize).toHaveBeenCalledOnce();
        stop();
        page.dispatchEvent(new Event("resize"));
        expect(resize).toHaveBeenCalledOnce();
    });
});
