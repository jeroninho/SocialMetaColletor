import { useEffect } from "react";

// Pages that are always light (landing, login) paint the document background white while
// mounted: with the app's dark theme, overscroll would otherwise show the dark background
// around the white page. Ref-counted, so overlapping mounts (StrictMode's double effect, or
// one light page replacing another) restore the original value exactly once, at the end.
let users = 0;
let previous = "";

export function useLightDocument() {
  useEffect(() => {
    const root = document.documentElement;
    if (users++ === 0) previous = root.style.backgroundColor;
    root.style.backgroundColor = "#ffffff";
    return () => {
      if (--users === 0) root.style.backgroundColor = previous;
    };
  }, []);
}
