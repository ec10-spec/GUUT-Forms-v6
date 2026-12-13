import React, { useEffect, useState } from "react";
import Logo from "./Logo.jsx";
import Icon from "./Icon.jsx";

/**
 * Floating top bar for people who are not signed in (layout from the "Open" landing design).
 * Desktop: logo, How it works, Who it is for, Plans (sections of the landing page), Explore, Sign in, Start free.
 * Phone: logo, Sign in, Start free and a menu button that opens the section links.
 */
export default function PublicBar({ route, onNavigate }) {
  const [menu, setMenu] = useState(false);
  useEffect(() => { setMenu(false); }, [route.name]);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e) => e.key === "Escape" && setMenu(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menu]);
  const go = (hash) => { setMenu(false); onNavigate(hash); };
  const link = (hash, label, active) => (
    <button key={hash} className={`pub-link ${active ? "active" : ""}`} onClick={() => go(hash)} aria-current={active ? "page" : undefined}>{label}</button>
  );
  const at = (focus) => route.name === "about" && (route.focus || "about") === focus;
  const links = [
    link("/about", "How it works", at("about")),
    link("/who", "Who it is for", at("who")),
    link("/plans", "Plans", at("plans")),
    link("/explore", "Explore", route.name === "explore"),
  ];
  return (
    <header className="pub-bar">
      <button className="pub-brand" onClick={() => go("/")} aria-label="GUUT Forms home"><Logo variant="horizontal" height={30} /></button>
      <nav className="pub-nav" aria-label="Main">
        <span className="pub-links">{links}</span>
        <button className={`pub-signin ${route.name === "signin" ? "active" : ""}`} onClick={() => go("/signin")}>Sign in</button>
        <button className="primary pub-start" onClick={() => go("/signup")}>Start free</button>
        <button className="icon-btn pub-menu-btn" onClick={() => setMenu((m) => !m)} aria-label="Menu" aria-expanded={menu}><Icon name={menu ? "close" : "menu"} size={22} /></button>
      </nav>
      {menu && (
        <>
          <div className="pub-sheet-backdrop" onClick={() => setMenu(false)} />
          <div className="pub-sheet" role="menu">{links}</div>
        </>
      )}
    </header>
  );
}
