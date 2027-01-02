import { useEffect, useState } from 'react';
import DataTable from 'datatables.net';

import { escapeHtml, linkHtml } from '/src/utils/html';

import CustomDataTable from '/src/components/tables/DataTable';

const sorters = DataTable.ext.type.order as Record<string, (cell: string) => number>;
sorters['rating-pre'] = rating => parseFloat(rating) || 0; // "unrated" comes first

export default function CodeforcesTable() {

    const [rows, setRows] = useState<string[][]>([]);

    useEffect(() => {
        void fetch('/.netlify/functions/codeforces-sheet-data')
            .then(res => res.text())
            .then(text => {
                setRows(text.split(/\r?\n/).slice(1)
                    .map(line => line.split('\t'))
                    .filter(cells => cells.length > 1 && cells[1].trim() !== '') // a row needs a name
                    .map(([rating, name, cfLink, subLink]) => [
                        escapeHtml(rating),
                        linkHtml(cfLink, name, 'table-link'),
                        linkHtml(subLink, 'Codeforces', 'table-link'),
                    ]));
            }).catch(() => undefined);
    }, []);

    return (
        <CustomDataTable
            id="codeforces-table"
            title="Codeforces Problem List"
            columns={['Rating', 'Problem', 'Submission']}
            rows={rows}
            sortType="rating"
        />
    );
}
