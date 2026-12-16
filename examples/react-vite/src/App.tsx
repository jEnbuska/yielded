import { useState } from "react";
import { Yielded } from "@jenbuska/yielded";

function App() {
  const [count, setCount] = useState(0);
  const [items, setItems] = useState<number[]>([]);

  const handleIncrement = async () => {
    const next = count + 1;
    setCount(next);

    // Use Yielded to derive a list of doubled numbers up to the new count
    const newItems = await Yielded(
      (function* () {
        for (let i = 1; i <= next; i++) yield i;
      })(),
      Yielded.map((n) => n * 2),
    ).toArray();
    setItems(newItems);
  };

  return (
    <div style={{ fontFamily: "sans-serif", padding: "2rem" }}>
      <h1>Yielded React Example</h1>
      <button id="increment-btn" onClick={handleIncrement}>
        Increment
      </button>
      <p>
        Count: <span id="count-display">{count}</span>
      </p>
      <ul id="items-list">
        {items.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

export default App;
