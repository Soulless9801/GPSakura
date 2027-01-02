import './Pagination.css';

interface PaginationProps {
    page: number;
    setPage: (page: number) => void;
    postsLength: number;
    pageSize: number;
}

export default function Pagination({ page, setPage, postsLength, pageSize }: PaginationProps) {
    const pageCount = Math.ceil(postsLength / pageSize);
    const maxButtons = 3;

    const getPageNumbers = () => {
        if (pageCount <= maxButtons + 2) {
            return Array.from({ length: pageCount }, (_, i) => i);
        }
        const pages: Array<number | "ellipsis"> = [];
        const left = Math.max(1, page - 1);
        const right = Math.min(pageCount - 2, page + 1);

        pages.push(0);

        if (left > 1) {pages.push("ellipsis");}

        for (let i = left; i <= right; i++) {
            pages.push(i);
        }

        if (right < pageCount - 2) {pages.push("ellipsis");}

        pages.push(pageCount - 1);

        return pages;
    };

    const arrow = (label: string, target: number, disabled: boolean) => (
        <button onClick={() => { setPage(target); }} disabled={disabled} className={`paginationButton${disabled ? " disabled" : ""}`}>
            {label}
        </button>
    );
    const atStart = page <= 0;
    const atEnd = page >= pageCount - 1;

    return (
        <div className="pagination">
            {arrow("\u219E", 0, atStart)}
            {arrow("\u2190", page - 1, atStart)}
            {getPageNumbers().map((num, idx) => (
                <button
                    key={idx}
                    onClick={() => { if (num !== "ellipsis") { setPage(num); } }}
                    className={`paginationButton${page === num ? " active" : ""} ${num === "ellipsis" ? " disabled" : ""}`}
                >
                    {num === "ellipsis" ? "…" : num + 1}
                </button>
            ))}
            {arrow("\u2192", page + 1, atEnd)}
            {arrow("\u21A0", pageCount - 1, atEnd)}
        </div>
    );
}
