import { useEffect, useState } from "react";
import { SettingsPage } from "./pages/Settings";
import { ProjectsPage } from "./pages/Projects";
import { PipelinePage } from "./pages/Pipeline";

function useHash(): string {
  const [hash, setHash] = useState(location.hash || "#/projects");
  useEffect(() => {
    const on = () => setHash(location.hash || "#/projects");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

export function App() {
  const hash = useHash();
  const m = /^#\/projects\/([A-Za-z0-9-]+)$/.exec(hash);
  return (
    <>
      <header>
        <strong>Personal BYOK AI Game Studio</strong>
        <nav><a href="#/projects">Proyek</a> <a href="#/settings">Pengaturan</a></nav>
      </header>
      <main>{hash === "#/settings" ? <SettingsPage /> : m ? <PipelinePage key={m[1]} id={m[1]!} /> : <ProjectsPage />}</main>
    </>
  );
}
