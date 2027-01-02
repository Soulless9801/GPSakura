import { lazy, Suspense, useEffect, useState } from 'react';
import DataTable from 'datatables.net';

import { formatDate } from '/src/utils/time';
import { escapeHtml, linkHtml } from '/src/utils/html';
import { queryCollection } from '/src/services/request';

import CustomDataTable from '/src/components/tables/DataTable';
import TextParser from '/src/components/tools/TextParser/TextParser';

// The highlighter is large, and is only needed once a problem is opened.
const CodeBlock = lazy(() => import('/src/components/tools/CodeBlock/CodeBlock'));

const DIVISIONS = ['bronze', 'silver', 'gold', 'platinum'];
const sorters = DataTable.ext.type.order as Record<string, (cell: string) => number>;
sorters['division-pre'] = division => DIVISIONS.indexOf(division.toLowerCase());

interface ProblemRow {
    id: string;
    division: string;
    link: string;
    title: string;
}

interface ProblemData {
    title: string;
    created: string;
    body?: string;
    submission: string;
    language: string;
    updated: string;
}

export default function USACOTable() {

    const [problem, setProblem] = useState<ProblemData | null>(null);
    const [rows, setRows] = useState<string[][]>([]);

    useEffect(() => {
        void queryCollection<ProblemRow[]>({ col: "usaco", loc: "firebaseUSACOProblems" })
            .then(problems => {
                setRows(problems.map(({ id, division, link, title }) => [
                    escapeHtml(division.charAt(0).toUpperCase() + division.slice(1)),
                    linkHtml(link, title),
                    `<button class="view-btn" data-id="${escapeHtml(id)}">View</button>`,
                ]));
            }).catch(() => undefined);
    }, []);

    // DataTables draws the rows, so their buttons cannot have React handlers.
    useEffect(() => {
        const onDocumentClick = (event: MouseEvent): void => {
            const button = event.target instanceof Element ? event.target.closest<HTMLElement>(".view-btn") : null;
            if (!button?.dataset.id) {return;}
            void queryCollection<ProblemData>({ col: "problems", loc: "firebaseProblemData", id: button.dataset.id })
                .then(setProblem)
                .catch(() => undefined);
        };
        document.addEventListener("click", onDocumentClick);
        return () => { document.removeEventListener("click", onDocumentClick); };
    }, []);

    return (
        <CustomDataTable
            id="usaco-table"
            title="USACO Problem List"
            columns={['Division', 'Problem', 'Submission']}
            rows={rows}
            sortType="division"
        >
            {problem && (
                <section>
                    <h2>{problem.title}</h2>
                    <div className="timestamp">Posted {formatDate(problem.created)}</div>
                    <TextParser text={problem.body ? problem.body : "Explanation Pending"} />
                    <Suspense fallback={null}><CodeBlock code={problem.submission} lang={problem.language} /></Suspense>
                    <div className="timestamp">Last Updated {formatDate(problem.updated)}</div>
                </section>
            )}
        </CustomDataTable>
    );
}
