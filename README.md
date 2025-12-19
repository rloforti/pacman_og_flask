
# Pac‑Man (OG‑style, Flask)

A Pac‑Man clone that implements classic ghost personalities and scatter/chase cycles (simplified for readability). Maze is 28×31 tiles; ghosts synchronize to a level‑1 timing schedule; power pellets trigger frightened mode (blue + flashing).

## Features
- **28×31 maze**, gate and ghost house.
- **Ghost AI personalities**: Blinky (chaser), Pinky (ambusher, 4 tiles ahead with up‑bug), Inky (vector using Blinky + Pac‑Man), Clyde (chase unless within 8 tiles then scatter).
- **Scatter/Chase cycles**: 7s/20s, 7s/20s, 5s/20s, 5s/∞ (level‑1 style).
- **Frightened mode**: ~6s with flashing in the last ~2s, reduced speed; eaten ghosts become **eyes** and return to the house.
- Horizontal **tunnel wrap**.

> This is inspired by documented behavior of the original arcade (references below) but intentionally simplified (grid movement, tie‑breaking, exact speeds, fruit timing, etc. are not pixel‑perfect).

## Run locally
```bash
python -m venv .venv
# Windows: .\.venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python app.py
# http://localhost:5000
```

## Deploy to Render
- Build: `pip install -r requirements.txt`
- Start: `gunicorn app:app`
- Set **Root Directory** to `pacman_og_flask` (or place these files at your repo root).

## References
- Ghost behavior, scatter/chase cycles, maze size 28×31: GameInternals “Understanding Pac‑Man Ghost Behavior” by Chad Birch. https://gameinternals.com/understanding-pac-man-ghost-behavior 
- Scatter/Chase timing overview & 28×31 grid mention: Pac‑Man movement & patterns article. https://pacman30thanniversary.net/pacman-ghost-movement-pattern/ 
- Maze size constraint discussed: Shaun LeBron’s Pac‑Man Maze Generation. https://shaunlebron.github.io/pacman-mazegen/
