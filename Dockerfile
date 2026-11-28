# Vireon strategy simulation: the game server (game/server.py) plus the Claude Code CLI for Live AI.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Claude Code CLI: Live AI calls `claude -p` with the subscription token in CLAUDE_CODE_OAUTH_TOKEN.
RUN npm install -g @anthropic-ai/claude-code

WORKDIR /app
COPY game ./game

# Listen on all interfaces; Live AI stays off until LIVE_AI=1 and a token are set on the host.
ENV HOST=0.0.0.0 PORT=8000 LIVE_AI=0 IS_SANDBOX=1 PYTHONUNBUFFERED=1
EXPOSE 8000

CMD ["python3", "game/server.py"]
