/** Calls `onResize` when the element or the window changes size. */
export function observeElementSize(element: Element, onResize: () => void): () => void {
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { onResize(); });
    observer?.observe(element);
    window.addEventListener("resize", onResize);
    return () => {
        observer?.disconnect();
        window.removeEventListener("resize", onResize);
    };
}
