# Builds Cycle for the Vault CDN into dist/.
#
# CYCLE IS THREE DEPLOYABLES FROM ONE REPO. The variant is chosen by
# src/scenes/config.js, which is NOT committed (see README.md) -- it sets
# `game_type` to CARBON_GAME / NITROGEN_GAME / WATER_GAME, and the game reads
# that to pick its assets, text and its OGD app id (CYCLE_CARBON /
# CYCLE_NITROGEN / CYCLE_WATER). The old `deploy-carbon` / `deploy-nitrogen` /
# `deploy-water` targets below each rsync the whole tree to a different path on
# theyardgames.org, which only worked because a human edited config.js by hand
# in between. That manual step is now a make target: `make config-carbon` etc.
# generate config.js, so the three builds are reproducible in CI.
#
#   make build-carbon      -> dist/ holding the carbon build
#   make build-nitrogen    -> dist/ holding the nitrogen build
#   make build-water       -> dist/ holding the water build
#   make build             -> all three, into dist-carbon/ dist-nitrogen/ dist-water/
#
# CI (.github/workflows/publish.yml) runs one `make build-$VARIANT` per variant
# in a matrix and publishes each to its own Vault slug:
#   https://builds.vaultlearninggames.org/fieldday/{carbon,nitrogen,water}/<branch>/
#
# NOTE: the old `build: run` target shelled out to `open ./index.html`, which
# cannot work on a CI runner.

OUT := dist
BUNDLE := src/utils/ogdlog.bundle.js
CONFIG := src/scenes/config.js

# Repo files that aren't part of the game. jowilder/lakeland use `rsync -a` here;
# this uses tar instead so the build also runs on hosts without rsync installed.
EXCLUDES := --exclude=./.git --exclude=./.github --exclude=./.gitignore --exclude=.DS_Store \
	--exclude=./dist --exclude=./dist-carbon --exclude=./dist-nitrogen --exclude=./dist-water \
	--exclude=./makefile --exclude=./Makefile --exclude=./README.md \
	--exclude=./rsync-exclude --exclude=./old --exclude=./node_modules --exclude=./test \
	--exclude=./design.txt --exclude=./todo \
	--exclude=./package.json --exclude=./package-lock.json

.PHONY: build build-carbon build-nitrogen build-water clean run server bundle test \
	config-carbon config-nitrogen config-water bytes

node_modules:
	npm ci

# Bundles the opengamedata-log-js package (an ES module) into an IIFE that the
# game's plain <script> tags can load.
bundle: node_modules
	npm run build:log

# Checks the bundled logger produces the expected OGD 1.0 request for all three
# variants, including that each sends its own app id. No network.
# Measures the OGD 1.0 enrichment cost in real captured POST bytes, baseline
# (OGD1.0 branch head) vs enriched (working tree), on the CARBON variant -- all
# three variants log identical shapes. Exits non-zero over the 20% gate.
bytes: bundle config-carbon
	node test/ogdbytes.js

test: bundle
	node test/ogdlog.smoke.js

# --- variant selection -----------------------------------------------------
# Generates the uncommitted src/scenes/config.js documented in README.md.
config-carbon:
	@printf 'var CARBON_GAME   = 0;\nvar NITROGEN_GAME = 1;\nvar WATER_GAME    = 2;\nconst game_type = CARBON_GAME;\n' > $(CONFIG)
config-nitrogen:
	@printf 'var CARBON_GAME   = 0;\nvar NITROGEN_GAME = 1;\nvar WATER_GAME    = 2;\nconst game_type = NITROGEN_GAME;\n' > $(CONFIG)
config-water:
	@printf 'var CARBON_GAME   = 0;\nvar NITROGEN_GAME = 1;\nvar WATER_GAME    = 2;\nconst game_type = WATER_GAME;\n' > $(CONFIG)

# --- builds ----------------------------------------------------------------
build-carbon: bundle config-carbon
	@$(MAKE) --no-print-directory stage OUT=$(OUT) VARIANT=carbon
build-nitrogen: bundle config-nitrogen
	@$(MAKE) --no-print-directory stage OUT=$(OUT) VARIANT=nitrogen
build-water: bundle config-water
	@$(MAKE) --no-print-directory stage OUT=$(OUT) VARIANT=water

stage:
	rm -rf $(OUT) && mkdir -p $(OUT)
	tar -cf - $(EXCLUDES) ./ | tar -xf - -C $(OUT)/
	@test -f $(OUT)/$(CONFIG) || { echo "config.js missing from $(OUT)"; exit 1; }
	@echo "Built Cycle ($(VARIANT)) into $(OUT)/"

# All three at once, for local checking.
build: bundle
	@$(MAKE) --no-print-directory config-carbon   && $(MAKE) --no-print-directory stage OUT=dist-carbon   VARIANT=carbon
	@$(MAKE) --no-print-directory config-nitrogen && $(MAKE) --no-print-directory stage OUT=dist-nitrogen VARIANT=nitrogen
	@$(MAKE) --no-print-directory config-water    && $(MAKE) --no-print-directory stage OUT=dist-water    VARIANT=water

clean:
	rm -rf $(OUT) dist-carbon dist-nitrogen dist-water $(BUNDLE) $(CONFIG)

# Local play: open the game, or serve it at http://localhost:8000
run:
	open ./index.html

server:
	python3 -m http.server 8000

deploy-nitrogen:
	rsync -vrc * tyg@theyardgames.org:/httpdocs/game/nitrogen --exclude-from rsync-exclude
deploy-water:
	rsync -vrc * tyg@theyardgames.org:/httpdocs/game/water --exclude-from rsync-exclude
deploy-carbon:
	rsync -vrc * tyg@theyardgames.org:/httpdocs/game/carbon --exclude-from rsync-exclude

deploy-nitrogen-test:
	rsync -vrc * tyg@theyardgames.org:/httpdocs/game/nitrogen/test --exclude-from rsync-exclude
