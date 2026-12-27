#!/usr/bin/env bash
# Je tenhle commit pořád nejnovější na své větvi? Dva pushe krátce po sobě nasazují souběžně a starší běh
# může doběhnout jako poslední: 27. 12. 2026 tak vrátil test na starou verzi. Starší běh proto nenasazuje,
# nasadí ten novější. Když se vršek větve nedá zjistit, nasadí se jako dřív.
set -euo pipefail

head=$(git ls-remote origin "$GITHUB_REF" | cut -f1) || head=""
if [ -z "$head" ]; then
  echo "::warning::Vršek větve se nepodařilo zjistit, nasazuje se bez kontroly pořadí."
  newest=true
elif [ "$head" = "$GITHUB_SHA" ]; then
  newest=true
else
  echo "::notice::Na větvi je novější commit ${head:0:8}, ${GITHUB_SHA:0:8} se nenasadí. Nasadí se s novějším během."
  newest=false
fi
echo "newest=$newest" >> "$GITHUB_OUTPUT"
