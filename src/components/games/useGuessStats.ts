import { useStoredState } from "/src/utils/storage";

/** How the player has done so far, kept under keys that start with the game's name. */
export function useGuessStats(game: string) {
    const [sum, setSum] = useStoredState(`${game}Sum`, 0);
    const [count, setCount] = useStoredState(`${game}Count`, 0);
    const [giveUp, setGiveUp] = useStoredState(`${game}GiveUp`, 0);

    return {
        recordWin: (guesses: number) => {
            setSum(prev => prev + guesses);
            setCount(prev => prev + 1);
        },
        recordGiveUp: () => { setGiveUp(prev => prev + 1); },
        summary: `
            Total Games Completed: ${String(count)}
            \n\n
            Average Guesses: ${count === 0 ? "0" : (sum / count).toFixed(2)}
            \n\n
            Total Games Given Up: ${String(giveUp)}
        `,
    };
}
