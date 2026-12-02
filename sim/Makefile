SHELL := /bin/bash
# Bancs d'essai des modules sans dépendance Arduino, compilés pour le PC.
# Seule dépendance tierce : ArduinoJson (en-têtes seuls), pour le canal de
# commande — récupérée automatiquement dans tiers/ à la version du firmware.
#
#   make            compile tous les bancs
#   make test       compile et lance tout
#   make regulation lance seulement les scenarios de regulation
#   make anneau     lance seulement l'anneau d'historique
#   make format     lance seulement l'echappement JSON et les horaires
#   make qr         lance seulement l'encodeur QR de l'ecran d'appairage
#   make protocole  lance seulement le canal de commande (vrai code du firmware)
#   make migration  relecture d'une memoire NVS ecrite par un firmware plus ancien
#   make liaisons   regles de liaison sonde <-> zone et assistant d'identification
#   make soleil     lever et coucher du soleil (cycle jour/nuit cale sur le soleil)
#   make majauto    versions, anti-retour, manifeste, deploiement, mises a jour automatiques
#   make suivi      suivi rapproche : reglage, echeance, compteurs, file du journal
#   make csv N=2    trace detaillee du scenario N de la regulation dans run.csv
#   make sanitize   rejoue tout sous AddressSanitizer et UndefinedBehaviorSanitizer
#   make fuzz       libFuzzer (clang) sur format, anneau, QR, protocole, régulation, liaisons, soleil et mises à jour
#   make couverture lignes couvertes par les bancs (gcov), echoue sous SEUIL_COUVERTURE %
#   make tidy       clang-tidy sur les modules compilables ici

CXX      ?= g++
CXXFLAGS ?= -std=c++11 -O2 -Wall -Wextra
SANFLAGS  = -std=c++11 -O1 -Wall -Wextra -fsanitize=address,undefined -fno-omit-frame-pointer
N        ?= 1
DUREE    ?= 60
CLANGXX  ?= clang++
SEUIL_COUVERTURE ?= 80

# ArduinoJson pour le PC : même version que outils/bibliotheques.txt.
ARDUINOJSON_VERSION = 7.4.2
ARDUINOJSON_INC ?= tiers/arduinojson/src
INC = -I.. -I$(ARDUINOJSON_INC)

BANCS = simulateur test-anneau test-format test-qr test-protocole test-migration test-liaisons test-soleil test-majauto test-suivi test-traces
SRC_PROTOCOLE = ../protocole.cpp ../format.cpp ../controle.cpp ../reglages.cpp ../signature.cpp ../majauto.cpp ../suivi.cpp

all: $(BANCS)

$(ARDUINOJSON_INC)/ArduinoJson.h:
	mkdir -p tiers
	git clone --quiet --depth 1 --branch v$(ARDUINOJSON_VERSION) https://github.com/bblanchon/ArduinoJson tiers/arduinojson

simulateur: simulateur.cpp ../controle.cpp ../controle.h
	$(CXX) $(CXXFLAGS) -o $@ simulateur.cpp ../controle.cpp -lm

test-anneau: test-anneau.cpp ../anneau.cpp ../anneau.h
	$(CXX) $(CXXFLAGS) -o $@ test-anneau.cpp ../anneau.cpp

test-format: test-format.cpp ../format.cpp ../format.h
	$(CXX) $(CXXFLAGS) -o $@ test-format.cpp ../format.cpp

test-qr: test-qr.cpp ../qr.cpp ../qr.h
	$(CXX) $(CXXFLAGS) -o $@ test-qr.cpp ../qr.cpp

test-protocole: test-protocole.cpp socle-factice.h $(SRC_PROTOCOLE) ../protocole.h ../reglages.h ../signature.h ../majauto.h $(ARDUINOJSON_INC)/ArduinoJson.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-protocole.cpp $(SRC_PROTOCOLE) -lm

test-migration: test-migration.cpp ../reglages.cpp ../reglages.h ../controle.cpp
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-migration.cpp ../reglages.cpp ../controle.cpp -lm

test-liaisons: test-liaisons.cpp ../liaisons.cpp ../liaisons.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-liaisons.cpp ../liaisons.cpp -lm

test-soleil: test-soleil.cpp ../soleil.cpp ../soleil.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-soleil.cpp ../soleil.cpp -lm

test-majauto: test-majauto.cpp ../majauto.cpp ../majauto.h $(ARDUINOJSON_INC)/ArduinoJson.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-majauto.cpp ../majauto.cpp

test-suivi: test-suivi.cpp ../suivi.cpp ../suivi.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-suivi.cpp ../suivi.cpp

test-traces: test-traces.cpp ../traces.cpp ../traces.h
	$(CXX) $(CXXFLAGS) $(INC) -o $@ test-traces.cpp ../traces.cpp

test: regulation anneau format qr protocole migration liaisons soleil majauto suivi traces

regulation: simulateur
	./simulateur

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

sanitize: $(ARDUINOJSON_INC)/ArduinoJson.h
	$(CXX) $(SANFLAGS) -o san_simulateur simulateur.cpp ../controle.cpp -lm && ./san_simulateur
	$(CXX) $(SANFLAGS) -o san_anneau     test-anneau.cpp ../anneau.cpp     && ./san_anneau
	$(CXX) $(SANFLAGS) -o san_format     test-format.cpp ../format.cpp     && ./san_format
	$(CXX) $(SANFLAGS) -o san_qr         test-qr.cpp ../qr.cpp             && ./san_qr
	$(CXX) $(SANFLAGS) $(INC) -o san_protocole test-protocole.cpp $(SRC_PROTOCOLE) -lm && ./san_protocole
	$(CXX) $(SANFLAGS) $(INC) -o san_migration test-migration.cpp ../reglages.cpp ../controle.cpp -lm && ./san_migration
	$(CXX) $(SANFLAGS) $(INC) -o san_liaisons test-liaisons.cpp ../liaisons.cpp -lm && ./san_liaisons
	$(CXX) $(SANFLAGS) $(INC) -o san_soleil test-soleil.cpp ../soleil.cpp -lm && ./san_soleil
	$(CXX) $(SANFLAGS) $(INC) -o san_majauto test-majauto.cpp ../majauto.cpp && ./san_majauto
	$(CXX) $(SANFLAGS) $(INC) -o san_suivi test-suivi.cpp ../suivi.cpp && ./san_suivi
	$(CXX) $(SANFLAGS) $(INC) -o san_traces test-traces.cpp ../traces.cpp && ./san_traces

# Fuzzing : clang et sa bibliothèque libFuzzer (paquet libclang-rt-<n>-dev).
# Le corpus de départ est engendré par le harnais lui-même ; -max_len borne la
# taille des entrées, ce qui suffit à ces analyseurs de petites chaînes.
fuzz: fuzz.cpp socle-factice.h ../format.cpp ../anneau.cpp ../qr.cpp ../controle.cpp ../protocole.cpp ../reglages.cpp ../liaisons.cpp ../soleil.cpp ../signature.cpp ../majauto.cpp ../suivi.cpp $(ARDUINOJSON_INC)/ArduinoJson.h
	$(CLANGXX) -std=c++11 -O1 -g -fsanitize=fuzzer,address,undefined -fno-omit-frame-pointer $(INC) \
	  -o fuzz fuzz.cpp ../format.cpp ../anneau.cpp ../qr.cpp ../controle.cpp ../protocole.cpp ../reglages.cpp ../liaisons.cpp ../soleil.cpp ../signature.cpp ../majauto.cpp ../suivi.cpp -lm
	mkdir -p corpus && ./fuzz corpus -max_total_time=$(DUREE) -max_len=600 -print_final_stats=1 > fuzz.log 2>&1 \
	  || { tail -n 60 fuzz.log; exit 1; }
	@tail -n 12 fuzz.log

# Couverture de lignes des modules du firmware par les bancs (gcov). Chaque
# module est compilé une fois en objet instrumenté, lié dans tous les bancs qui
# l'utilisent : les exécutions s'additionnent dans un seul compteur par fichier.
# Le seuil porte sur chaque fichier du firmware, pas sur les bancs eux-mêmes.
MODULES = controle anneau format qr protocole reglages liaisons soleil signature majauto suivi traces
COVFLAGS = -std=c++11 -O0 --coverage $(INC)
couverture: $(ARDUINOJSON_INC)/ArduinoJson.h
	rm -rf couverture && mkdir -p couverture
	for m in $(MODULES); do $(CXX) $(COVFLAGS) -c ../$$m.cpp -o couverture/$$m.o || exit 1; done
	$(CXX) $(COVFLAGS) -o couverture/simulateur simulateur.cpp couverture/controle.o -lm && ./couverture/simulateur > /dev/null
	$(CXX) $(COVFLAGS) -o couverture/anneau test-anneau.cpp couverture/anneau.o && ./couverture/anneau > /dev/null
	$(CXX) $(COVFLAGS) -o couverture/format test-format.cpp couverture/format.o && ./couverture/format > /dev/null
	$(CXX) $(COVFLAGS) -o couverture/qr test-qr.cpp couverture/qr.o && ./couverture/qr > /dev/null
	$(CXX) $(COVFLAGS) -o couverture/protocole test-protocole.cpp couverture/protocole.o couverture/format.o couverture/controle.o couverture/reglages.o couverture/signature.o couverture/majauto.o couverture/suivi.o -lm && ./couverture/protocole > /dev/null
	$(CXX) $(COVFLAGS) -o couverture/migration test-migration.cpp couverture/reglages.o couverture/controle.o -lm && ./couverture/migration > /dev/null
	$(CXX) $(COVFLAGS) -o couverture/liaisons test-liaisons.cpp couverture/liaisons.o -lm && ./couverture/liaisons > /dev/null
	$(CXX) $(COVFLAGS) -o couverture/soleil test-soleil.cpp couverture/soleil.o -lm && ./couverture/soleil > /dev/null
	$(CXX) $(COVFLAGS) -o couverture/majauto test-majauto.cpp couverture/majauto.o && ./couverture/majauto > /dev/null
	$(CXX) $(COVFLAGS) -o couverture/suivi test-suivi.cpp couverture/suivi.o && ./couverture/suivi > /dev/null
	$(CXX) $(COVFLAGS) -o couverture/traces test-traces.cpp couverture/traces.o && ./couverture/traces > /dev/null
	cd couverture && for m in $(MODULES); do gcov -o . ../../$$m.cpp > /dev/null 2>&1; done; \
	  for m in $(MODULES); do \
	    p=$$(grep -h "Lines executed" <(gcov -n -o . ../../$$m.cpp 2>/dev/null | grep -A1 "File '.*/$$m.cpp'") | sed 's/.*executed://;s/%.*//'); \
	    echo "$$m $$p"; \
	  done > resume.txt; \
	  awk -v seuil=$(SEUIL_COUVERTURE) '{ ok = ($$2+0 >= seuil); printf("   %-7s %-12s %6.2f %%\n", ok ? "[ OK ]" : "[ECHEC]", $$1 ".cpp", $$2); if (!ok) echec = 1 } END { exit echec }' resume.txt
	@echo "=== COUVERTURE : chaque module du firmware au-dessus de $(SEUIL_COUVERTURE) % ==="

# clang-tidy sur ce qui se compile ici (les modules Arduino ne le peuvent pas).
tidy: $(ARDUINOJSON_INC)/ArduinoJson.h
	clang-tidy --quiet -checks='-*,bugprone-*,clang-analyzer-*,performance-*,-bugprone-easily-swappable-parameters,-bugprone-narrowing-conversions,-bugprone-implicit-widening-of-multiplication-result,-bugprone-branch-clone,-bugprone-signed-char-misuse,-clang-analyzer-security.insecureAPI.DeprecatedOrUnsafeBufferHandling' \
	  -warnings-as-errors='*' -header-filter='.*/(controle|anneau|format|qr|protocole|reglages|liaisons|soleil|signature|majauto|suivi|traces)\.h' \
	  ../controle.cpp ../anneau.cpp ../format.cpp ../qr.cpp ../protocole.cpp ../reglages.cpp ../liaisons.cpp ../soleil.cpp ../signature.cpp ../majauto.cpp ../suivi.cpp ../traces.cpp -- -std=c++11 -I.. -isystem $(ARDUINOJSON_INC)

csv: simulateur
	./simulateur --csv $(N) > run.csv
	@echo "Trace ecrite dans run.csv (colonnes : t_s, temperature, consigne, demande, charge, tapis)"

clean:
	rm -rf $(BANCS) san_simulateur san_anneau san_format san_qr san_protocole san_migration san_liaisons san_soleil san_majauto san_suivi fuzz fuzz.log corpus crash-* run.csv couverture

.PHONY: all test regulation anneau format qr protocole migration liaisons soleil majauto sanitize fuzz couverture tidy csv clean
