import Join from "/src/shengji/components/Join/Join";
import Test from "/src/shengji/components/Test/Test";

import "./ShengJiApp.css";

export default function ShengJiApp() {

    return (
        <div className="sjWrapper">
            <Join />
            <hr />
            <Test />
        </div>
    );
}
