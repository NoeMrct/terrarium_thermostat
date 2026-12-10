SHELL := /bin/bash
# Bancs d'essai des modules sans dépendance Arduino, compilés pour le PC.
# Seule dépendance tierce : ArduinoJson (en-têtes seuls), pour le canal de
# commande — récupérée automatiquement dans tiers/ à la version du firmware.
#
#   make            compile tous les bancs
#   make test       compile et lance tout
#   make regulation lance seulement les scenarios de regulation (et le module seul)
#   make precision  exigence de precision (95 % a +/-0,5 C, 1 C de depassement au plus)
#                   sur la plaque du prototype, ses variantes et des plaques tirees au hasard
#   make anneau     lance seulement l'anneau d'historique
#   make format     lance seulement l'echappement JSON et les horaires
#   make qr         lance seulement l'encodeur QR de l'ecran d'appairage
#   make protocole  lance seulement le canal de commande (vrai code du firmware)
#   make migration  relecture d'une memoire NVS ecrite par un firmware plus ancien
#   make liaisons   regles de liaison sonde <-> zone et assistant d'identification
#   make soleil     lever et coucher du soleil (cycle jour/nuit cale sur le soleil)
#   make majauto    versions, anti-retour, manifeste, deploiement, mises a jour automatiques
#   make suivi      suivi rapproche : reglage, echeance, compteurs, file du journal
#   make traces     journal des coupures et echappement des traces
#   make recoins    chaque refus, borne et garde-fou des modules (regulation comprise)
#   make csv N=2    trace detaillee du scenario N de la regulation dans run.csv
#   make sanitize   rejoue tout sous AddressSanitizer et UndefinedBehaviorSanitizer
#   make fuzz       libFuzzer (clang) sur format, anneau, QR, protocole, régulation, liaisons, soleil et mises à jour
#   make couverture regions, fonctions, lignes et branches couvertes par les bancs
#                   (clang, llvm-cov) ; echoue sous SEUIL_COUVERTURE % (100 par defaut)
#   make tidy       clang-tidy sur les modules compilables ici

CXX      ?= g++
CXXFLAGS ?= -std=c++11 -O2 -Wall -Wextra
SANFLAGS  = -std=c++11 -O1 -Wall -Wextra -fsanitize=address,undefined -fno-omit-frame-pointer
N        ?= 1
DUREE    ?= 60
CLANGXX  ?= clang++
SEUIL_COUVERTURE ?= 100
LLVM_PROFDATA ?= llvm-profdata
LLVM_COV ?= llvm-cov

# Les modules du firmware, rangés dans src/ à côté du croquis (le seul
# sous-dossier qu'Arduino compile).
FW = ../src

# ArduinoJson pour le PC : même version que outils/bibliotheques.txt.
ARDUINOJSON_VERSION = 7.4.2
ARDUINOJSON_INC ?= tiers/arduinojson/src
INC = -I$(FW) -I$(ARDUINOJSON_INC)

BANCS = simulateur banc-precision test-regulation test-anneau test-format test-qr test-protocole test-migration test-liaisons test-soleil test-majauto test-suivi test-traces test-recoins
SRC_PROTOCOLE = $(FW)/protocole.cpp $(FW)/format.cpp $(FW)/controle.cpp $(FW)/regulation.cpp $(FW)/reglages.cpp $(FW)/signature.cpp $(FW)/majauto.cpp $(FW)/suivi.cpp
MOD_RECOINS = anneau format qr soleil signature suivi liaisons traces reglages controle regulation majauto
SRC_RECOINS = $(addprefix $(FW)/,$(addsuffix .cpp,$(MOD_RECOINS)))

all: $(BANCS)

$(ARDUINOJSON_INC)/ArduinoJson.h:
	mkdir -p tiers
	git clone --quiet --depth 1 --branch v$(ARDUINOJSON_VERSION) https://github.com/bblanchon/ArduinoJson tiers/arduinojson

simulateur: simulateur.cpp $(FW)/controle.cpp $(FW)/controle.h $(FW)/regulation.cpp $(FW)/regulation.h
	$(CXX) $(CXXFLAGS) -o $@ simulateur.cpp $(FW)/controle.cpp $(FW)/regulation.cpp -lm

banc-precision: precision.cpp plante.h $(FW)/controle.cpp $(FW)/controle.h $(FW)/regulation.cpp $(FW)/regulation.h
	$(CXX) $(CXXFLAGS) -o $@ precision.cpp $(FW)/controle.cpp $(FW)/regulation.cpp -lm

test-regulation: test-regulation.cpp $(FW)/regulation.cpp $(FW)/regulation.h
	$(CXX) $(CXXFLAGS) -o $@ test-regulation.cpp $(FW)/regulation.cpp -lm

test-anneau: test-anneau.cpp $(FW)/anneau.cpp $(FW)/anneau.h
	$(CXX) $(CXXFLAGS) -o $@ test-anneau.cpp $(FW)/anneau.cpp

test-format: test-format.cpp $(FW)/format.cpp $(FW)/format.h
	$(CXX) $(CXXFLAGS) -o $@ test-format.cpp $(FW)/format.cpp

test-qr: test-qr.cpp $(FW)/qr.cpp $(FW)/qr.h
	$(CXX) $(CXXFLAGS) -o $@ test-qr.cpp $(FW)/qr.cpp

test-protocole: test-protocole.cpp socle-factice.h $(SRC_PROTOCOLE) $(FW)/protocole.h $(FW)/reglages.h $(FW)/signature.h $(FW)/majauto.h $(ARDUINOJSON_INC)/ArduinoJson.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-protocole.cpp $(SRC_PROTOCOLE) -lm

test-migration: test-migration.cpp $(FW)/reglages.cpp $(FW)/reglages.h $(FW)/controle.cpp $(FW)/regulation.cpp
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-migration.cpp $(FW)/reglages.cpp $(FW)/controle.cpp $(FW)/regulation.cpp -lm

test-liaisons: test-liaisons.cpp $(FW)/liaisons.cpp $(FW)/liaisons.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-liaisons.cpp $(FW)/liaisons.cpp -lm

test-soleil: test-soleil.cpp $(FW)/soleil.cpp $(FW)/soleil.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-soleil.cpp $(FW)/soleil.cpp -lm

test-majauto: test-majauto.cpp $(FW)/majauto.cpp $(FW)/majauto.h $(ARDUINOJSON_INC)/ArduinoJson.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-majauto.cpp $(FW)/majauto.cpp

test-suivi: test-suivi.cpp $(FW)/suivi.cpp $(FW)/suivi.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-suivi.cpp $(FW)/suivi.cpp

test-traces: test-traces.cpp $(FW)/traces.cpp $(FW)/traces.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-traces.cpp $(FW)/traces.cpp

test-recoins: test-recoins.cpp $(SRC_RECOINS) $(ARDUINOJSON_INC)/ArduinoJson.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-recoins.cpp $(SRC_RECOINS) -lm

test: regulation precision anneau format qr protocole migration liaisons soleil majauto suivi traces recoins

regulation: simulateur test-regulation
	./test-regulation
	./simulateur

# Porte bloquante : 100 plaques tirées au hasard par scénario, puis 40 sous une
# sonde deux fois plus bruitée, des lectures parasites et une boucle retenue.
precision: banc-precision
	./banc-precision --mc 100
	./banc-precision --mc 40 --pics 0.01 --bruit 0.12 --calages

anneau: test-anneau
	./test-anneau

format: test-format
	./test-format

qr: test-qr
	./test-qr

protocole: test-protocole
	./test-protocole

migration: test-migration
	./test-migration

liaisons: test-liaisons
	./test-liaisons

soleil: test-soleil
	./test-soleil

majauto: test-majauto
	./test-majauto

suivi: test-suivi
	./test-suivi

traces: test-traces
	./test-traces

recoins: test-recoins
	./test-recoins

sanitize: $(ARDUINOJSON_INC)/ArduinoJson.h
	$(CXX) $(SANFLAGS) -o san_simulateur simulateur.cpp $(FW)/controle.cpp $(FW)/regulation.cpp -lm && ./san_simulateur
	$(CXX) $(SANFLAGS) -o san_regulation test-regulation.cpp $(FW)/regulation.cpp -lm && ./san_regulation
	$(CXX) $(SANFLAGS) -o san_precision precision.cpp $(FW)/controle.cpp $(FW)/regulation.cpp -lm && ./san_precision --mc 4
	$(CXX) $(SANFLAGS) -o san_anneau     test-anneau.cpp $(FW)/anneau.cpp     && ./san_anneau
	$(CXX) $(SANFLAGS) -o san_format     test-format.cpp $(FW)/format.cpp     && ./san_format
	$(CXX) $(SANFLAGS) -o san_qr         test-qr.cpp $(FW)/qr.cpp             && ./san_qr
	$(CXX) $(SANFLAGS) $(INC) -o san_protocole test-protocole.cpp $(SRC_PROTOCOLE) -lm && ./san_protocole
	$(CXX) $(SANFLAGS) $(INC) -o san_migration test-migration.cpp $(FW)/reglages.cpp $(FW)/controle.cpp $(FW)/regulation.cpp -lm && ./san_migration
	$(CXX) $(SANFLAGS) $(INC) -o san_liaisons test-liaisons.cpp $(FW)/liaisons.cpp -lm && ./san_liaisons
	$(CXX) $(SANFLAGS) $(INC) -o san_soleil test-soleil.cpp $(FW)/soleil.cpp -lm && ./san_soleil
	$(CXX) $(SANFLAGS) $(INC) -o san_majauto test-majauto.cpp $(FW)/majauto.cpp && ./san_majauto
	$(CXX) $(SANFLAGS) $(INC) -o san_suivi test-suivi.cpp $(FW)/suivi.cpp && ./san_suivi
	$(CXX) $(SANFLAGS) $(INC) -o san_traces test-traces.cpp $(FW)/traces.cpp && ./san_traces
	$(CXX) $(SANFLAGS) $(INC) -o san_recoins test-recoins.cpp $(SRC_RECOINS) -lm && ./san_recoins

# Fuzzing : clang et sa bibliothèque libFuzzer (paquet libclang-rt-<n>-dev).
# Le corpus de départ est engendré par le harnais lui-même ; -max_len borne la
# taille des entrées, ce qui suffit à ces analyseurs de petites chaînes.
fuzz: fuzz.cpp socle-factice.h $(FW)/format.cpp $(FW)/anneau.cpp $(FW)/qr.cpp $(FW)/controle.cpp $(FW)/regulation.cpp $(FW)/protocole.cpp $(FW)/reglages.cpp $(FW)/liaisons.cpp $(FW)/soleil.cpp $(FW)/signature.cpp $(FW)/majauto.cpp $(FW)/suivi.cpp $(ARDUINOJSON_INC)/ArduinoJson.h
	$(CLANGXX) -std=c++11 -O1 -g -fsanitize=fuzzer,address,undefined -fno-omit-frame-pointer $(INC) \
	  -o fuzz fuzz.cpp $(FW)/format.cpp $(FW)/anneau.cpp $(FW)/qr.cpp $(FW)/controle.cpp $(FW)/regulation.cpp $(FW)/protocole.cpp $(FW)/reglages.cpp $(FW)/liaisons.cpp $(FW)/soleil.cpp $(FW)/signature.cpp $(FW)/majauto.cpp $(FW)/suivi.cpp -lm
	mkdir -p corpus && ./fuzz corpus -max_total_time=$(DUREE) -max_len=600 -print_final_stats=1 > fuzz.log 2>&1 \
	  || { tail -n 60 fuzz.log; exit 1; }
	@tail -n 12 fuzz.log

# Couverture des modules du firmware par les bancs (clang, llvm-cov) : régions,
# fonctions, lignes et branches. Chaque module est compilé une fois en objet
# instrumenté, lié dans tous les bancs qui l'utilisent : les exécutions
# s'additionnent dans un seul profil. Le seuil (100 % par défaut) porte sur
# chaque fichier du firmware, en-têtes compris (fonctions en ligne), et sur
# chacune des quatre mesures, pas sur les bancs eux-mêmes. Le détail ligne à
# ligne reste dans couverture/detail.txt.
#
# llvm-cov prévient de « functions have mismatched data » : une fonction en
# ligne d'un en-tête, définie mais pas appelée dans une unité de compilation, y
# laisse un enregistrement vide, sans compteur, qu'il écarte au profit de celui
# des unités qui l'appellent. Cet avertissement-là seul est filtré.
MODULES = controle regulation anneau format qr protocole reglages liaisons soleil signature majauto suivi traces
COVFLAGS = -std=c++11 -O0 -g -fprofile-instr-generate -fcoverage-mapping $(INC)
COV = couverture
SOURCES_COUV = $(addprefix $(FW)/,$(addsuffix .cpp,$(MODULES))) $(wildcard $(addprefix $(FW)/,$(addsuffix .h,$(MODULES))))
SANS_ENREG_VIDES = 2> >(grep -v "functions have mismatched data" >&2)
BANCS_COUV = simulateur regulation precision anneau format qr protocole migration liaisons soleil majauto suivi traces recoins
# Le banc de précision, en version courte : les variantes et deux tirages.
ARGS_precision = --mc 2
couverture: $(ARDUINOJSON_INC)/ArduinoJson.h
	rm -rf $(COV) && mkdir -p $(COV)
	for m in $(MODULES); do $(CLANGXX) $(COVFLAGS) -c $(FW)/$$m.cpp -o $(COV)/$$m.o || exit 1; done
	$(CLANGXX) $(COVFLAGS) -o $(COV)/simulateur simulateur.cpp $(COV)/controle.o $(COV)/regulation.o -lm
	$(CLANGXX) $(COVFLAGS) -o $(COV)/regulation test-regulation.cpp $(COV)/regulation.o -lm
	$(CLANGXX) $(COVFLAGS) -o $(COV)/precision precision.cpp $(COV)/controle.o $(COV)/regulation.o -lm
	$(CLANGXX) $(COVFLAGS) -o $(COV)/anneau test-anneau.cpp $(COV)/anneau.o
	$(CLANGXX) $(COVFLAGS) -o $(COV)/format test-format.cpp $(COV)/format.o
	$(CLANGXX) $(COVFLAGS) -o $(COV)/qr test-qr.cpp $(COV)/qr.o
	$(CLANGXX) $(COVFLAGS) -o $(COV)/protocole test-protocole.cpp $(addprefix $(COV)/,protocole.o format.o controle.o regulation.o reglages.o signature.o majauto.o suivi.o) -lm
	$(CLANGXX) $(COVFLAGS) -o $(COV)/migration test-migration.cpp $(COV)/reglages.o $(COV)/controle.o $(COV)/regulation.o -lm
	$(CLANGXX) $(COVFLAGS) -o $(COV)/liaisons test-liaisons.cpp $(COV)/liaisons.o -lm
	$(CLANGXX) $(COVFLAGS) -o $(COV)/soleil test-soleil.cpp $(COV)/soleil.o -lm
	$(CLANGXX) $(COVFLAGS) -o $(COV)/majauto test-majauto.cpp $(COV)/majauto.o
	$(CLANGXX) $(COVFLAGS) -o $(COV)/suivi test-suivi.cpp $(COV)/suivi.o
	$(CLANGXX) $(COVFLAGS) -o $(COV)/traces test-traces.cpp $(COV)/traces.o
	$(CLANGXX) $(COVFLAGS) -o $(COV)/recoins test-recoins.cpp $(addprefix $(COV)/,$(addsuffix .o,$(MOD_RECOINS))) -lm
	for b in $(BANCS_COUV); do \
	  args=""; [ $$b = precision ] && args="$(ARGS_precision)"; \
	  LLVM_PROFILE_FILE=$(COV)/$$b.profraw ./$(COV)/$$b $$args > $(COV)/$$b.log 2>&1 || { echo "Banc $$b en echec :"; tail -n 20 $(COV)/$$b.log; exit 1; }; \
	done
	$(LLVM_PROFDATA) merge -o $(COV)/tout.profdata $(COV)/*.profraw
	$(LLVM_COV) report $(COV)/simulateur $(addprefix -object $(COV)/,$(filter-out simulateur,$(BANCS_COUV))) \
	  -instr-profile=$(COV)/tout.profdata $(SOURCES_COUV) > $(COV)/rapport.txt $(SANS_ENREG_VIDES)
	$(LLVM_COV) show $(COV)/simulateur $(addprefix -object $(COV)/,$(filter-out simulateur,$(BANCS_COUV))) \
	  -instr-profile=$(COV)/tout.profdata -show-branches=count -show-expansions \
	  $(SOURCES_COUV) > $(COV)/detail.txt $(SANS_ENREG_VIDES)
	@printf "   %-7s %-14s %8s %9s %8s %9s\n" "" "module" "regions" "fonctions" "lignes" "branches"
	@awk -v seuil=$(SEUIL_COUVERTURE) ' \
	  $$1 ~ /\.(cpp|h)$$/ && $$2 ~ /^[0-9]+$$/ { \
	    ok = 1; s = ""; \
	    for (i = 0; i < 4; i++) { \
	      t = $$(2 + 3 * i); m = $$(3 + 3 * i); p = t ? 100 * (t - m) / t : 100; \
	      if (p < seuil) ok = 0; s = s sprintf(" %8.2f%%", p); \
	    } \
	    printf("   %-7s %-14s%s\n", ok ? "[ OK ]" : "[ECHEC]", $$1, s); \
	    if (!ok) echec = 1; if ($$1 ~ /\.cpp$$/) n++; \
	  } \
	  END { if (n != split("$(MODULES)", liste, " ")) { print "   modules manquants au rapport"; exit 1 } exit echec }' $(COV)/rapport.txt
	@echo "=== COUVERTURE : chaque module du firmware a $(SEUIL_COUVERTURE) % ou plus (regions, fonctions, lignes, branches) ==="

# clang-tidy sur ce qui se compile ici (les modules Arduino ne le peuvent pas).
tidy: $(ARDUINOJSON_INC)/ArduinoJson.h
	clang-tidy --quiet -checks='-*,bugprone-*,clang-analyzer-*,performance-*,-bugprone-easily-swappable-parameters,-bugprone-narrowing-conversions,-bugprone-implicit-widening-of-multiplication-result,-bugprone-branch-clone,-bugprone-signed-char-misuse,-clang-analyzer-security.insecureAPI.DeprecatedOrUnsafeBufferHandling' \
	  -warnings-as-errors='*' -header-filter='.*/(controle|regulation|anneau|format|qr|protocole|reglages|liaisons|soleil|signature|majauto|suivi|traces)\.h' \
	  $(FW)/controle.cpp $(FW)/regulation.cpp $(FW)/anneau.cpp $(FW)/format.cpp $(FW)/qr.cpp $(FW)/protocole.cpp $(FW)/reglages.cpp $(FW)/liaisons.cpp $(FW)/soleil.cpp $(FW)/signature.cpp $(FW)/majauto.cpp $(FW)/suivi.cpp $(FW)/traces.cpp -- -std=c++11 -I$(FW) -isystem $(ARDUINOJSON_INC)

csv: simulateur
	./simulateur --csv $(N) > run.csv
	@echo "Trace ecrite dans run.csv (colonnes : t_s, temperature, consigne, demande, charge, tapis)"

clean:
	rm -rf $(BANCS) san_simulateur san_regulation san_precision san_anneau san_format san_qr san_protocole san_migration san_liaisons san_soleil san_majauto san_suivi san_traces san_recoins fuzz fuzz.log corpus crash-* run.csv couverture

.PHONY: all test regulation precision anneau format qr protocole migration liaisons soleil majauto suivi traces recoins sanitize fuzz couverture tidy csv clean
