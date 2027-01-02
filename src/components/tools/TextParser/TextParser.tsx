import { useEffect, useRef, type RefObject } from 'react';
import { parseMarkdown } from '/src/utils/parse';

import renderMathInElement from 'katex/contrib/auto-render';

import 'katex/dist/katex.min.css';
import './TextParser.css';

interface TextParserProps {
    ref?: RefObject<HTMLDivElement | null>;
    text: string;
    className?: string;
}

export default function TextParser({ ref, text, className = "" }: TextParserProps) {

    const ownRef = useRef<HTMLDivElement>(null);
    const containerRef = ref ?? ownRef;

    useEffect(() => {
        if (!containerRef.current) {return;}

        containerRef.current.innerHTML = parseMarkdown(text);

        renderMathInElement(containerRef.current, {
            delimiters: [
                { left: "\\[", right: "\\]", display: true },
                { left: "\\(", right: "\\)", display: false },
            ],
        });
    }, [text]);

    return <div ref={containerRef} className={`textParserContainer ${className}`} />;
}
