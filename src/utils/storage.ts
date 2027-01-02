import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/** The saved value, or the default if there is none or storage is corrupt or blocked. */
export function loadValue<T>(key: string, defaultValue: T): T {
    try {
        const raw = localStorage.getItem(key);
        return raw === null ? defaultValue : JSON.parse(raw) as T;
    } catch {
        return defaultValue;
    }
}

/** State that the browser remembers between visits. */
export function useStoredState<T>(key: string, defaultValue: T): [T, Dispatch<SetStateAction<T>>] {
    const [value, setValue] = useState(() => loadValue(key, defaultValue));
    useEffect(() => {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch {
            // The page should still work when storage is full or blocked.
        }
    }, [key, value]);
    return [value, setValue];
}
