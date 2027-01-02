import { useState, useEffect, type CSSProperties, type ReactNode } from "react";

import "./Modal.css";

interface ModalProps {
    title: ReactNode;
    description: ReactNode;
    buttonText: ReactNode;
    buttonStyle?: CSSProperties;
    buttonClassName?: string;
}

/** A button that opens a window over the page. */
export default function Modal({ title, description, buttonText, buttonStyle = {}, buttonClassName = "" }: ModalProps) {
    const [open, setOpen] = useState(false);
    const close = () => { setOpen(false); };

    useEffect(() => {
        if (!open) {return;}
        const previous = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === "Escape") {close();}
        };
        window.addEventListener("keydown", onKey);
        return () => {
            document.body.style.overflow = previous;
            window.removeEventListener("keydown", onKey);
        };
    }, [open]);

    return (
        <>
            <button style={buttonStyle} className={buttonClassName} onClick={() => { requestAnimationFrame(() => { setOpen(true); }); }}>{buttonText}</button>

            <section className={`modalRoot ${open ? "open" : ""}`} aria-hidden={!open}>
                <div className="modalBackdrop" onClick={close} />
                <div className="ui-panel modalPanel">
                    <button className="modalClose" onClick={close}>✕</button>
                    <h2 style={{textAlign: "start"}}>{title}</h2>
                    <br/>
                    <div>{description}</div>
                </div>
            </section>
        </>
    );
}
