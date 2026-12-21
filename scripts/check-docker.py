#!/usr/bin/env python3
"""Static check: every COPY/ADD source in the Dockerfile exists and is not excluded by .dockerignore."""
import fnmatch, glob, os, re, sys
ign = [l.strip().rstrip("/") for l in open(".dockerignore")] if os.path.exists(".dockerignore") else []
ign = [l for l in ign if l and not l.startswith("#")]
def ignored(p):
    p = p.strip("./")
    return any(fnmatch.fnmatch(p, g.lstrip("/")) or p == g.lstrip("/") or p.startswith(g.lstrip("/") + "/") for g in ign if not g.startswith("!"))
bad = 0
for line in open("Dockerfile"):
    m = re.match(r"\s*(COPY|ADD)\s+(?:--\S+\s+)*(.+)", line, re.I)
    if not m or "--from=" in line: continue
    for src in m.group(2).split()[:-1]:
        if src.startswith("http"): continue
        hits = glob.glob(src) or ([src] if os.path.exists(src) else [])
        if not hits: print(f"ERROR: {src} does not exist"); bad = 1
        elif any(ignored(h) for h in hits): print(f"ERROR: {src} is excluded by .dockerignore"); bad = 1
sys.exit(bad)
