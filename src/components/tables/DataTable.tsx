import { useRef, type ReactNode } from 'react';

import 'datatables.net-dt/css/dataTables.dataTables.min.css';
import DataTable, { type DataTableRef } from 'datatables.net-react';
import DT from 'datatables.net-dt';
import type { Config as DataTableConfig } from 'datatables.net';

DataTable.use(DT);

import Select from '/src/components/tools/Select/Select';

import '/src/components/tables/DataTable.css'

const OPTIONS: DataTableConfig = {
    scrollX: true,
    destroy: true,
    layout: {
        topStart: null,
        topEnd: null,
    },
    lengthMenu: [5, 10, 20, 50, 100],
    language: {
        paginate: {
            last: '&#8608;',
            first: '&#8606;',
            next: '&#8594;',
            previous: '&#8592;',
        }
    },
    columns: [{ width: '10%' }, { width: '80%' }, { width: '10%' }],
};

interface CustomDataTableProps {
    id: string;
    title: string;
    columns: [string, string, string];
    rows: string[][];
    /** The DataTables sort type of the first column. */
    sortType: string;
    children?: ReactNode;
}

export default function CustomDataTable({ id, title, columns, rows, sortType, children }: CustomDataTableProps) {

    const tableRef = useRef<DataTableRef>(null);
    const options: DataTableConfig = {
        ...OPTIONS,
        columnDefs: [
            { targets: 0, type: sortType },
            { targets: 2, orderable: false, searchable: false },
        ],
    };

    return (
        <section className="table-wrapper">
            <h2 className="table-title">{title}</h2>
            <div className="table-header row row-cols-1 row-cols-md-2 gy-3 gy-md-0">
                <div className="col text-center text-md-start">
                    <Select
                        options={['5', '10', '20', '50', '100'].map(length => ({ value: length, label: length }))}
                        defaultIndex={0}
                        onChange={e => {
                            tableRef.current?.dt()?.page.len(Number(e.value)).draw();
                        }}
                        labelL="Showing"
                        labelR="entries per page"
                    />
                </div>
                <div className="col text-center text-md-end">
                    <label>
                        Search:
                        <input 
                            type="search" 
                            placeholder="" 
                            onChange={e => {
                                tableRef.current?.dt()?.search(e.target.value).draw();
                            }}
                            className="table-search"
                        />
                    </label>
                </div>
            </div>
            <DataTable data={rows} ref={tableRef} options={options} className="table table-hover display-nowrap row-border table-custom" id={id}>
                <thead>
                    <tr>
                        {columns.map(col => <th key={col}>{col}</th>)}
                    </tr>
                </thead>
            </DataTable>
            {children}
        </section>
    );
}
