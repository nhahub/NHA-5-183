import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/cormorant-garamond/latin-400.css";
import "@fontsource/cormorant-garamond/latin-500.css";
import "@fontsource/cormorant-garamond/latin-600.css";
import "@fontsource/noto-sans-arabic/arabic-400.css";
import "@fontsource/noto-sans-arabic/arabic-500.css";
import "@fontsource/noto-sans-arabic/arabic-600.css";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
const TeamPage = React.lazy(() => import("./team/TeamPage"));
import "./styles.css";
import './museum/curated-museum.css';
import './entrance.css';
const Experience = React.lazy(() => import("./intelligence/Experience"));

const path = window.location.pathname;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {path.startsWith("/explore") ||
    path.startsWith("/insights") ||
    path.startsWith("/idea") ? (
      <React.Suspense
        fallback={
          <div className="loading-screen">
            <h1>MuseAI</h1>
            <p>Opening your experience…</p>
          </div>
        }
      >
        <Experience />
      </React.Suspense>
    ) : path.startsWith("/team") ? (
      <React.Suspense fallback={<div className="loading-screen">Musi Ai</div>}><TeamPage /></React.Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>,
);

import "./museum/immersive.css";
