import { lazy, Suspense, useState } from "react";

import "./Join.css";

const GameRoom = lazy(() => import("/src/shengji/components/GameRoom/GameRoom"));

export default function Join() {

    // Live Game

    const [tempId, setTempId] = useState<string>("");
    const [roomId, setRoomId] = useState<string | null>(null);

    const [username, setUsername] = useState<string>("");

    const prevRoom = localStorage.getItem("sjRoomId");
    const prevUser = localStorage.getItem("sjUsername");

    const joinRoom = () => {
        if (!tempId || !username || !/^[a-zA-Z0-9_-]+$/.test(tempId.trim())) {return;}
        localStorage.setItem("sjRoomId", tempId);
        localStorage.setItem("sjUsername", username);
        setRoomId(tempId);
    };

    const rejoinRoom = () => {
        if (!prevRoom || !prevUser) {return;}
        setTempId(prevRoom);
        setUsername(prevUser);
        setRoomId(prevRoom);
    };

    return (
        <div className="sjJoin">
            {!roomId || !username ? (   
                <div className="ui-panel">
                    <h2 className="sjJoinTitle">Play</h2>
                    <div className="ui-cluster sjJoinForm">
                        <input type="text" aria-label="Username" placeholder="Username" value={username} onChange={(e) => { setUsername(e.target.value); }} />
                        <input type="text" aria-label="Room ID" placeholder="Room ID" value={tempId} onChange={(e) => { setTempId(e.target.value); }} />
                        <button onClick={joinRoom}>Join Room</button>
                        {prevRoom && prevUser && (
                            <button onClick={rejoinRoom} className="sjRejoinCard">
                                Rejoin Room <strong>{prevRoom}</strong> as <strong>{prevUser}</strong>
                            </button>
                        )}
                    </div>
                </div>
            ) : (
                <div className="sjGame">
                    <button onClick={() => { setRoomId(null); }}>Leave Room</button>
                    <Suspense fallback={null}><GameRoom roomId={roomId} username={username} /></Suspense>
                </div>
            )}
        </div>
    );
}
