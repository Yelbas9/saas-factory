#!/bin/bash
# Double-clique ce fichier dans le Finder pour ouvrir le tableau de bord.
cd "$(dirname "$0")"
export PATH="$HOME/.npm-global/bin:$HOME/.local/bin:$HOME/.claude/local:/opt/homebrew/bin:/usr/local/bin:$PATH"
npm start
