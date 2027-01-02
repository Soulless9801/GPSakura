import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';

import { useStoredState } from '/src/utils/storage';
import { queryCollection } from '/src/services/request';

import BlogPost from '/src/components/blog/BlogPost/BlogPost';
import Select from '/src/components/tools/Select/Select';
import Pagination from '/src/components/tools/Pagination/Pagination';
import Modal from '/src/components/tools/Modal/Modal';

import './BlogApp.css';

interface BlogPostData {
    id: string | number;
    title: string;
    body: string;
    created: string;
    updated: string;
}

type SortBy = 'updated' | 'created' | 'title' | 'pinned';

const LENGTH_OPTIONS = ['1', '2', '5', '10', '15', '20'].map(length => ({ value: length, label: length }));

const SORT_OPTIONS: Array<{ value: SortBy; label: string }> = [
    { value: 'updated', label: 'Last Updated' },
    { value: 'created', label: 'Creation Time' },
    { value: 'title', label: 'Title' },
    { value: 'pinned', label: 'Pinned' },
];

const newestFirst = (a: string, b: string): number => new Date(b).getTime() - new Date(a).getTime();
const isPinned = (post: BlogPostData): boolean => localStorage.getItem(`pin_${String(post.id)}`) === 'true';

const COMPARE: Record<SortBy, (a: BlogPostData, b: BlogPostData) => number> = {
    updated: (a, b) => newestFirst(a.updated, b.updated),
    created: (a, b) => newestFirst(a.created, b.created),
    title: (a, b) => a.title.localeCompare(b.title),
    pinned: (a, b) => Number(isPinned(b)) - Number(isPinned(a)) || newestFirst(a.updated, b.updated),
};

export default function BlogApp() {

    const [posts, setPosts] = useState<BlogPostData[]>([]);
    const [page, setPage] = useState(0);

    const [length, setLength] = useStoredState('blogLength', 5);
    const [order, setOrder] = useStoredState('blogOrder', 0); // 1 is reversed
    const [sortBy, setSortBy] = useStoredState<SortBy>('blogSortBy', 'updated');

    const visiblePosts = posts.slice(page * length, (page + 1) * length);

    const sortPosts = (unsorted: BlogPostData[], by: SortBy): BlogPostData[] => {
        const sorted = [...unsorted].sort(COMPARE[by]);
        return order ? sorted.reverse() : sorted;
    };

    useEffect(() => {
        void queryCollection<BlogPostData[]>({ col: "posts", loc: "firebaseBlogPosts" })
            .then(fetched => { setPosts(sortPosts(fetched, sortBy)); });
    }, []);

    const blogMenu = (
        <div className="blogHeader">
            <div>
                <button onClick={() => {
                    setPosts(prev => sortPosts(prev, sortBy));
                    setPage(0);
                }}>
                    Refresh &#8635;
                </button>
            </div>
            <div>
                <Select 
                    id="blogLengthMenu"
                    options={LENGTH_OPTIONS}
                    defaultValue={length}
                    onChange={e => {
                        setPage(Math.floor(length * page / Number(e.value)));
                        setLength(Number(e.value));
                    }}
                    labelL={"Showing"}
                    labelR={"entries per page"}
                    className="blogLengthMenu"
                />
            </div>
            <div>
                <label htmlFor="blogSortDirection" className="blogLabelR">Sort Direction</label>
                <button
                    id="blogSortDirection"
                    className="blogSortDirectionButton"
                    onClick={() => {
                        setOrder(1 - order);
                        setPosts([...posts].reverse());
                    }}
                >
                    {order ? 'Reverse Alphabetical / Oldest' : 'Alphabetical / Newest'} <i className={`fa fa-arrow-${order ? "down-z-a" : "down-a-z"}`}></i>
                </button>
            </div>
            <div>
                <Select
                    id="blogSortMenu"
                    options={SORT_OPTIONS}
                    defaultValue={sortBy}
                    onChange={e => {
                        const value = e.value as SortBy;
                        setSortBy(value);
                        setPosts(prev => sortPosts(prev, value));
                        setPage(0);
                    }}
                    align='right'
                    labelL={"Sort By"}
                    className="blogSortMenu"
                />
            </div>
        </div>
    );

    return (
        <div className="blogAppContainer">
            <div className="text-center text-lg-start" style={{marginBottom: "var(--sep-distance-primary)"}}>
                <Modal title="Blog Menu" description={blogMenu} buttonText="Blog Menu"/>
            </div>
            <AnimatePresence mode="wait">
                <motion.div key={JSON.stringify(visiblePosts.map(p => p.id))} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
                    <div className="row">
                        {visiblePosts.map(post => (
                            <div key={post.id} className="col-12">
                                <BlogPost title={post.title} body={post.body} creationTime={post.created} updateTime={post.updated} postId={post.id}/>
                            </div>
                        ))}
                    </div>
                </motion.div>
            </AnimatePresence>
            <div className="row">
                <div className="col-12 d-flex justify-content-center">
                    <Pagination page={page} setPage={setPage} postsLength={posts.length} pageSize={length} />
                </div>
            </div>
        </div>
    );
}
