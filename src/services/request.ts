import type { Identity } from "/src/utils/verify";

export interface ClientRequest {
    payload?: Record<string, string | number | boolean | null>;
}

export interface GameRequest extends ClientRequest {
    action: string;
    identity: Identity | null;
    roomId: string;
}

const timeout = 1000; // UX timeout in ms

// UX throttling

function disableButtons(className: string) {

    const btns = document.querySelectorAll<HTMLButtonElement>(`.${className}`);

    btns.forEach(btn => {
        btn.disabled = true;
    });

    setTimeout(() => {
        btns.forEach(btn => {
            btn.disabled = false;
        });
    }, timeout);
}

/** POST to a Netlify function. */
export function postFunction(functionName: string, body?: object): Promise<Response> {
    return fetch(`/.netlify/functions/${functionName}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
    });
}

export async function clientRequest(request: ClientRequest, className: string, functionName: string): Promise<string | null> {
    disableButtons(className);
    const res = await postFunction(functionName, request);
    return res.ok ? res.text() : null;
}
