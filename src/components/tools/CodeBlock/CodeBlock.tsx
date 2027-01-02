import { ShikiHighlighter } from 'react-shiki';

import './CodeBlock.css';

interface CodeBlockProps {
    code?: string;
    lang?: string;
}

export default function CodeBlock({ code, lang = "cpp" }: CodeBlockProps) {

    return (

        <ShikiHighlighter
            language={lang}
            theme={{ light: "github-light", dark: "github-dark" }}
            defaultColor="light-dark()"
            className="code-block"
        >
            {code ? code.trim() : "// No Solution"}
        </ShikiHighlighter>

    );
};