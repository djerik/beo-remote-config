// Danish texts. The key is the English source text exactly as it appears in the code.
// Keys with a context (tc) are "<context>\u0004<English text>".

export default {
  "\"{action}\" is not a valid action name. Write it as type.action, e.g. light.toggle.":
    "\"{action}\" er ikke et gyldigt handlingsnavn. Skriv det som type.handling, fx light.toggle.",
  "\"{id}\" is not a valid entity ID. Write it as type.name, e.g. light.living_room.":
    "\"{id}\" er ikke et gyldigt enheds-id. Skriv det som type.navn, fx light.stue.",
  "\"{label}\": the icon {icon} could not be fetched; the button has text only.":
    "\"{label}\": ikonet {icon} kunne ikke hentes; knappen har kun tekst.",
  "\"{name}\" was sent through {blaster}.":
    "\"{name}\" er sendt gennem {blaster}.",
  "\"{text}\" is neither an entity from the list nor an ID such as light.living_room.":
    "\"{text}\" er hverken en enhed fra listen eller et id som light.stue.",
  "\"{url}\" is not a valid address. Enter the address you open Home Assistant with, e.g. http://homeassistant.local:8123.":
    "\"{url}\" er ikke en gyldig adresse. Skriv adressen, du åbner Home Assistant med, fx http://homeassistant.local:8123.",
  "(all ESPHome devices)":
    "(alle ESPHome-enheder)",
  "(all areas)":
    "(alle områder)",
  "(choose)":
    "(vælg)",
  "A connection to {host} was opened, but the answer does not look like Home Assistant (the \"auth_required\" message never came).":
    "Der blev oprettet forbindelse til {host}, men svaret ligner ikke Home Assistant (beskeden \"auth_required\" kom ikke).",
  "A long-lived access token from a user who is an administrator, if the tool is to write the automation itself.":
    "En langtidsholdbar adgangsnøgle fra en bruger, der er administrator, hvis værktøjet selv skal skrive automatiseringen.",
  "Action for {name}":
    "Handling for {name}",
  "Action in Home Assistant":
    "Handling i Home Assistant",
  "Action name":
    "Handlingens navn",
  "Action":
    "Handling",
  "Action…":
    "Handling…",
  "Activate the scene":
    "Aktivér scenen",
  "Add HA button":
    "Tilføj HA-knap",
  "Add a button that turns off all lights in the area (light.turn_off for the area)":
    "Tilføj en knap, der slukker alt lys i området (light.turn_off for området)",
  "Add it to automations.yaml, or paste it without \"- \" into the automation editor (⋮ → Edit in YAML).":
    "Tilføj den til automations.yaml, eller indsæt den uden \"- \" i automatiseringseditoren (⋮ → Redigér i YAML).",
  "Address and token are stored in this browser.":
    "Adresse og nøgle er gemt i denne browser.",
  "All timings must be positive numbers in microseconds.":
    "Alle tider skal være positive tal i mikrosekunder.",
  "All {n} codes for HA buttons are in use in this design.":
    "Alle {n} koder til HA-knapper er i brug i dette design.",
  "An ESP device with an IR LED can send the codes. This configuration gives Home Assistant the action esphome.<device name>_{action}, which the tool finds by itself the next time you connect. The YAML has not been compiled with ESPHome here.":
    "En ESP-enhed med en IR-lysdiode kan sende koderne. Denne konfiguration giver Home Assistant handlingen esphome.<enhedens navn>_{action}, som værktøjet finder af sig selv, næste gang du forbinder. YAML'en er ikke oversat med ESPHome her.",
  "An http:// address does not work from this page because it was loaded over HTTPS. Use Home Assistant’s https address, for example your Nabu Casa address.":
    "En http://-adresse virker ikke fra denne side, fordi den er hentet over HTTPS. Brug Home Assistants https-adresse, fx din Nabu Casa-adresse.",
  "An https address for Home Assistant, for example your Nabu Casa address (https://…ui.nabu.casa) or your own with a valid certificate. The tool was loaded over HTTPS, so the browser does not allow a connection to an http:// address such as http://homeassistant.local:8123.":
    "En https-adresse til Home Assistant, fx din Nabu Casa-adresse (https://…ui.nabu.casa) eller din egen med et gyldigt certifikat. Værktøjet er hentet over HTTPS, og så tillader browseren ikke forbindelse til en http://-adresse som http://homeassistant.local:8123.",
  "Area in Home Assistant":
    "Område i Home Assistant",
  "Area":
    "Område",
  "Areas in Home Assistant":
    "Områder i Home Assistant",
  "Automation in Home Assistant":
    "Automatisering i Home Assistant",
  "Beo5 → Home Assistant: HA buttons from the design \"{name}\".":
    "Beo5 → Home Assistant: HA-knapper fra designet \"{name}\".",
  "Broadlink transmits at its own fixed carrier frequency (around 38 kHz); the code is at {khz} kHz.":
    "Broadlink sender ved sin egen faste bærefrekvens (omkring 38 kHz); koden er på {khz} kHz.",
  "Button caption (at most {max} characters)":
    "Tekst på knappen (højst {max} tegn)",
  "Button caption for {name}":
    "Tekst på knappen for {name}",
  "Caption of the \"All off\" button":
    "Tekst på knappen \"Alt fra\"",
  "Checking the user's permissions …":
    "Kontrollerer brugerens rettigheder …",
  "Choose \"Action…\" in the table above.":
    "Vælg \"Handling…\" i tabellen ovenfor.",
  "Choose action for {name}":
    "Vælg handling for {name}",
  "Choose an IR blaster first.":
    "Vælg en IR-sender først.",
  "Choose an area. Each selected entity becomes an on-screen button with an icon and a short caption that triggers an action in Home Assistant through the IR receiver.":
    "Vælg et område. Hver valgt enhed bliver en skærmknap med ikon og kort tekst, som udløser en handling i Home Assistant gennem IR-modtageren.",
  "Choose at least one entity.":
    "Vælg mindst én enhed.",
  "Close / lower":
    "Luk / kør ned",
  "Code {code}, {place}.":
    "Kode {code}, {place}.",
  "Code":
    "Kode",
  "Codes of type \"{type}\" cannot be sent through an IR blaster in Home Assistant.":
    "Koder af typen \"{type}\" kan ikke sendes gennem en IR-sender i Home Assistant.",
  "Connect to Home Assistant…":
    "Forbind til Home Assistant…",
  "Connect":
    "Forbind",
  "Connected to Home Assistant {version}.":
    "Forbundet til Home Assistant {version}.",
  "Connected to Home Assistant.":
    "Forbundet til Home Assistant.",
  "Connecting…":
    "Forbinder…",
  "Copied to the clipboard.":
    "Kopieret til udklipsholderen.",
  "Create a zone from an area: choose lights, switches, covers, scenes, scripts and media players, and get an on-screen button for each. Area names are also suggested when you type in a zone's name field.":
    "Opret en zone ud fra et område: vælg lys, afbrydere, gardiner, scener, scripts og medieafspillere, og få en skærmknap for hver. Områdernes navne foreslås også, når du skriver i en zones navnefelt.",
  "Create room from Home Assistant":
    "Opret rum fra Home Assistant",
  "Create the buttons":
    "Opret knapperne",
  "Create the token in Home Assistant under your profile → Security → Long-lived access tokens. It gives full access to your Home Assistant. It is only sent to the address above and only stored in this browser if you ask for it; it is not included in the design file.":
    "Nøglen oprettes i Home Assistant under din profil → Sikkerhed → Langtidsholdbare adgangsnøgler. Den giver fuld adgang til din Home Assistant. Den sendes kun til adressen ovenfor og gemmes kun i denne browser, hvis du beder om det; den kommer ikke med i designfilen.",
  "Data (JSON, optional)":
    "Data (JSON, valgfrit)",
  "Data must be written as JSON, e.g. {\"brightness_pct\": 50}.":
    "Data skal skrives som JSON, fx {\"brightness_pct\": 50}.",
  "Disable":
    "Slå fra",
  "Disconnect":
    "Afbryd",
  "Download as file":
    "Hent som fil",
  "ESPHome 2021.12 to 2024.7":
    "ESPHome 2021.12 til 2024.7",
  "ESPHome 2024.8 or newer":
    "ESPHome 2024.8 eller nyere",
  "ESPHome device as IR blaster (YAML)":
    "ESPHome-enhed som IR-sender (YAML)",
  "ESPHome older than 2021.12 writes the NEC numbers with the bits in reverse order; the numbers below are reversed accordingly.":
    "ESPHome ældre end 2021.12 skriver NEC-tallene med bittene i omvendt rækkefølge; tallene nedenfor er vendt tilsvarende.",
  "ESPHome older than 2021.12":
    "ESPHome ældre end 2021.12",
  "ESPHome version":
    "ESPHome-udgave",
  "ESPHome":
    "ESPHome",
  "Each IR code in the editor now has a \"Test\" button. B&O's own commands (455 kHz) cannot be sent this way.":
    "Ved hver IR-kode i editoren er der nu en knap \"Afprøv\". B&O's egne kommandoer (455 kHz) kan ikke sendes på denne måde.",
  "Enable":
    "Slå til",
  "Enable/disable (toggle)":
    "Slå til/fra (skift)",
  "Entity in Home Assistant (ID)":
    "Enhed i Home Assistant (id)",
  "Entity, scene or script":
    "Enhed, scene eller script",
  "Event name":
    "Hændelsens navn",
  "Events received in Home Assistant":
    "Hændelser modtaget i Home Assistant",
  "Example for automations.yaml in Home Assistant 2024.10 or newer. Change the action to your own device.":
    "Eksempel til automations.yaml i Home Assistant 2024.10 eller nyere. Ret handlingen til din egen enhed.",
  "Faster":
    "Hurtigere",
  "Fetching icons … {done} of {total}":
    "Henter ikoner … {done} af {total}",
  "Fetching the icon …":
    "Henter ikonet …",
  "First choose an IR blaster under Home Assistant → Test codes.":
    "Vælg først en IR-sender under Home Assistant → Afprøv koder.",
  "First select a button in the grid, or use \"Trigger in Home Assistant…\" at a code list.":
    "Vælg først en knap i gitteret, eller brug \"Udløs i Home Assistant…\" ved en kodeliste.",
  "For the ESP device's configuration":
    "Til ESP-enhedens konfiguration",
  "Forget the connection":
    "Glem forbindelsen",
  "From ESPHome 2021.12, NEC is written as two 16-bit numbers with the least significant bit first; older versions write the bits in reverse order. Choose the version above if yours is older.":
    "Fra ESPHome 2021.12 skrives NEC som to 16-bit tal med mindst betydende bit først; ældre udgaver skriver bittene i omvendt rækkefølge. Vælg udgaven ovenfor, hvis din er ældre.",
  "Generated by Beo Remote Config from the design \"{name}\". Edit the buttons in the tool; changes made here are overwritten the next time the automation is sent from there.":
    "Dannet af Beo5-værktøjet ud fra designet \"{name}\". Ret knapperne i værktøjet; ændringer her overskrives, næste gang automatiseringen sendes derfra.",
  "Generated for {version}. Paste into the configuration of an ESP device that has already been added to Home Assistant (it then has an \"api:\" block).":
    "Dannet til {version}. Indsættes i konfigurationen for en ESP-enhed, der allerede er tilføjet til Home Assistant (den har så en \"api:\"-blok).",
  "Give the HA button a name.":
    "Giv HA-knappen et navn.",
  "Give the button for {name} a caption.":
    "Giv knappen for {name} en tekst.",
  "Give the duplicates new codes":
    "Giv dubletterne nye koder",
  "HA button \"{name}\" (NEC {code})":
    "HA-knap \"{name}\" (NEC {code})",
  "HA buttons in the design ({n} of {max})":
    "HA-knapper i designet ({n} af {max})",
  "HA buttons":
    "HA-knapper",
  "Hardware: a 38 kHz IR receiver (e.g. TSOP38238 or VS1838B) with its output on {pin}, in line of sight of the remote.":
    "Hardware: en 38 kHz IR-modtager (fx TSOP38238 eller VS1838B) med udgangen på {pin}, i frit sigte fra fjernbetjeningen.",
  "Hardware: an IR LED on {pin} (through a transistor if it needs to reach far).":
    "Hardware: en IR-lysdiode på {pin} (gennem en transistor, hvis den skal række langt).",
  "Home Assistant address":
    "Home Assistants adresse",
  "Home Assistant already has an automation with ID \"{id}\" (\"{alias}\") that was not written by this tool. Replace it with \"Beo5 buttons\"? Other automations are not touched.":
    "Home Assistant har allerede en automatisering med id \"{id}\" (\"{alias}\"), som ikke er skrevet af dette værktøj. Skal den erstattes af \"Beo5 buttons\"? Andre automatiseringer røres ikke.",
  "Home Assistant answered with an error: {message} ({code})":
    "Home Assistant svarede med en fejl: {message} ({code})",
  "Home Assistant at {host} did not allow the request from this page. This is almost always CORS: add {origin} under \"CORS allowed origins\" (Settings → System → Network → HTTP server in Home Assistant 2026.8 and newer; in older versions \"http: cors_allowed_origins:\" in configuration.yaml), and restart Home Assistant. Until then the YAML can be copied instead.":
    "Home Assistant på {host} tillod ikke forespørgslen fra denne side. Det skyldes næsten altid CORS: tilføj {origin} under \"CORS allowed origins\" (Indstillinger → System → Netværk → HTTP-server i Home Assistant 2026.8 og nyere; i ældre udgaver \"http: cors_allowed_origins:\" i configuration.yaml), og genstart Home Assistant. Indtil da kan YAML'en kopieres i stedet.",
  "Home Assistant did not answer \"{type}\" in time.":
    "Home Assistant svarede ikke på \"{type}\" i tide.",
  "Home Assistant did not answer the access token in time.":
    "Home Assistant svarede ikke på adgangsnøglen i tide.",
  "Home Assistant does not have the route /api/config/automation/config (response 404). It comes with the \"config\" integration, which is part of default_config. Check that default_config: or config: is in configuration.yaml, or copy the YAML.":
    "Home Assistant har ikke ruten /api/config/automation/config (svar 404). Den kommer med integrationen \"config\", som er en del af default_config. Kontrollér, at default_config: eller config: står i configuration.yaml, eller kopiér YAML'en.",
  "Home Assistant gave an unexpected response (HTTP {status}): {text}":
    "Home Assistant svarede uventet (HTTP {status}): {text}",
  "Home Assistant has no areas, or the list could not be fetched. Create areas under Settings → Areas, labels & zones.":
    "Home Assistant har ingen områder, eller listen kunne ikke hentes. Opret områder under Indstillinger → Områder, etiketter og zoner.",
  "Home Assistant rejected the access token ({detail}). Create a new long-lived access token under your profile → Security in Home Assistant, and paste the whole token.":
    "Home Assistant afviste adgangsnøglen ({detail}). Opret en ny langtidsholdbar adgangsnøgle under din profil → Sikkerhed i Home Assistant, og indsæt hele nøglen.",
  "Home Assistant rejected the automation: {message}":
    "Home Assistant afviste automatiseringen: {message}",
  "Home Assistant said the automation was saved, but it could not be read back. See the log under Settings → System → Logs.":
    "Home Assistant svarede, at automatiseringen er gemt, men den kunne ikke læses tilbage. Se loggen under Indstillinger → System → Logfiler.",
  "ID":
    "Id",
  "IR blaster":
    "IR-sender",
  "IR transmitter for testing codes from the Beo5 tool. Generated for {version}.":
    "IR-sender til afprøvning af koder fra Beo5-værktøjet. Dannet til {version}.",
  "If the configuration already has an \"api:\" block, move \"{key}:\" into it; \"api:\" may only appear once.":
    "Har konfigurationen allerede en \"api:\"-blok, flyttes \"{key}:\" ind i den; \"api:\" må kun stå én gang.",
  "If you cannot meet these, everything the tool makes for Home Assistant can also be copied as YAML and pasted into Home Assistant. That always works.":
    "Kan du ikke opfylde det, kan alt, hvad værktøjet laver til Home Assistant, også kopieres som YAML og sættes ind i Home Assistant. Det virker altid.",
  "In Home Assistant the action is called esphome.<device name>_{action}.":
    "I Home Assistant hedder handlingen esphome.<enhedens navn>_{action}.",
  "In Home Assistant":
    "I Home Assistant",
  "It has not been confirmed that this entity is a Broadlink; other integrations do not understand \"b64:\" codes.":
    "Det er ikke bekræftet, at denne enhed er en Broadlink; andre integrationer forstår ikke \"b64:\"-koder.",
  "Later":
    "Senere",
  "Let this event trigger something in Home Assistant through an IR receiver":
    "Lad denne hændelse udløse noget i Home Assistant gennem en IR-modtager",
  "Listen for {event}":
    "Lyt efter {event}",
  "Listening. Press an HA button on the remote while it points at the receiver.":
    "Lytter. Tryk på en HA-knap på fjernbetjeningen, mens den peger mod modtageren.",
  "Located on":
    "Sidder på",
  "Long-lived access token":
    "Langtidsholdbar adgangsnøgle",
  "Name (alias)":
    "Navn (alias)",
  "Name in Home Assistant":
    "Navn i Home Assistant",
  "Name of the HA button {name}":
    "Navn på HA-knappen {name}",
  "New HA button on the selected button \"{name}\" (short press)…":
    "Ny HA-knap på den valgte knap \"{name}\" (kort tryk)…",
  "New HA button on the selected button…":
    "Ny HA-knap på den valgte knap…",
  "New zone \"{name}\"":
    "Ny zone \"{name}\"",
  "No HA buttons have an action yet; choose one at the buttons in the tool.":
    "Ingen HA-knapper har en handling endnu; vælg en ved knapperne i værktøjet.",
  "No HA buttons have an action yet; there is nothing to send.":
    "Ingen HA-knapper har en handling endnu; der er intet at sende.",
  "No IR blaster was found: neither a remote entity from Broadlink nor an ESPHome device with the action {action}. YAML for an ESPHome transmitter is below.":
    "Der blev ikke fundet nogen IR-sender: hverken en remote-enhed fra Broadlink eller en ESPHome-enhed med handlingen {action}. YAML til en ESPHome-sender står nedenfor.",
  "No action (event only)":
    "Ingen handling (kun hændelsen)",
  "No entity with that name. Pick one from the list, type an ID such as light.living_room, or leave the field empty.":
    "Ingen enhed med det navn. Vælg en fra listen, skriv et id som light.stue, eller lad feltet stå tomt.",
  "None yet.":
    "Ingen endnu.",
  "Not tested: whether a Beo5 actually emits these codes at 38 kHz has not been measured on a real remote.":
    "Ikke afprøvet: om en Beo5 faktisk sender disse koder ved 38 kHz, er ikke målt på en rigtig fjernbetjening.",
  "Not tested:":
    "Ikke afprøvet:",
  "Nothing has been changed in Home Assistant.":
    "Intet er ændret i Home Assistant.",
  "On/off (toggle)":
    "Tænd/sluk (skift)",
  "Only events from the ESPHome device {id} (chosen while connected).":
    "Kun hændelser fra ESPHome-enheden {id} (valgt, da der var forbindelse).",
  "Only events from":
    "Kun hændelser fra",
  "Open / raise":
    "Åbn / kør op",
  "Open":
    "Åbn",
  "Open/close (toggle)":
    "Åbn/luk (skift)",
  "Other action…":
    "Anden handling…",
  "Paste a long-lived access token from Home Assistant.":
    "Indsæt en langtidsholdbar adgangsnøgle fra Home Assistant.",
  "Paste it into the automation editor (Create automation → ⋮ → Edit in YAML). In automations.yaml it must be a list item with \"- \" in front.":
    "Indsæt den i automatiseringseditoren (Opret automatisering → ⋮ → Redigér i YAML). I automations.yaml skal den stå som et listeelement med \"- \" foran.",
  "Pick an entity in Home Assistant, or type its ID.":
    "Vælg en enhed i Home Assistant, eller skriv dens id.",
  "Press":
    "Tryk",
  "Put the entity's icon on the button, to the left of the text":
    "Sæt enhedens ikon på knappen, til venstre for teksten",
  "Reading back …":
    "Læser tilbage …",
  "Reading the existing automation …":
    "Læser den eksisterende automatisering …",
  "Receiver pin":
    "Modtagerens ben",
  "Remember address and token in this browser":
    "Husk adresse og nøgle i denne browser",
  "Remove the HA button {name}":
    "Fjern HA-knappen {name}",
  "Replace the automation?":
    "Erstat automatiseringen?",
  "Replace":
    "Erstat",
  "Requirements:":
    "Forudsætninger:",
  "Return to dock":
    "Kør hjem til ladestationen",
  "Room":
    "Rum",
  "Run the automation":
    "Kør automatiseringen",
  "Run the script":
    "Kør scriptet",
  "Save action":
    "Gem handling",
  "Saving …":
    "Gemmer …",
  "Send codes through":
    "Send koder gennem",
  "Send to Home Assistant":
    "Send til Home Assistant",
  "Sending …":
    "Sender …",
  "Set temperature":
    "Sæt temperatur",
  "Show \"Trigger in Home Assistant…\" at the code lists for buttons, keys and the wheel":
    "Vis \"Udløs i Home Assistant…\" ved kodelisterne for knapper, taster og hjul",
  "Show the automation":
    "Vis automatiseringen",
  "Slower":
    "Langsommere",
  "Start":
    "Start",
  "Temperature (°C)":
    "Temperatur (°C)",
  "Test codes":
    "Afprøv koder",
  "Test through Home Assistant":
    "Afprøv via Home Assistant",
  "Test {name} through Home Assistant":
    "Afprøv {name} via Home Assistant",
  "Test":
    "Afprøv",
  "The Beo5 can only send infrared. An HA button is a button or key that sends a code no device uses. An IR receiver on an ESP board running ESPHome recognises the code and raises an event in Home Assistant.":
    "Beo5 kan kun sende infrarødt. En HA-knap er en knap eller tast, der sender en kode, som ingen apparater bruger. En IR-modtager på et ESP-kort med ESPHome genkender koden og rejser en hændelse i Home Assistant.",
  "The Broadlink packet ends in the middle of a value.":
    "Broadlink-pakken slutter midt i en værdi.",
  "The Broadlink packet is too short.":
    "Broadlink-pakken er for kort.",
  "The HA button \"{name}\" has been added ({action}). Update the automation \"Beo5 buttons\" under Home Assistant in the toolbar.":
    "HA-knappen \"{name}\" er lagt til ({action}). Opdatér automatiseringen \"Beo5 buttons\" under Home Assistant i værktøjslinjen.",
  "The HA button \"{name}\" has been added. The YAML for the receiver is under Home Assistant in the toolbar.":
    "HA-knappen \"{name}\" er lagt til. YAML til modtageren findes under Home Assistant i værktøjslinjen.",
  "The HA button number must be from 0 to {max}.":
    "HA-knappens nummer skal være fra 0 til {max}.",
  "The action applies to the area {area}. Pick an entity to change that.":
    "Handlingen gælder området {area}. Vælg en enhed for at ændre det.",
  "The action is incomplete.":
    "Handlingen er ufuldstændig.",
  "The area {area} has no lights, switches, covers, scenes, scripts or media players in Home Assistant.":
    "Området {area} har ingen lys, afbrydere, gardiner, scener, scripts eller medieafspillere i Home Assistant.",
  "The automation \"{alias}\" for Home Assistant 2024.10 or newer, generated by the Beo5 tool.":
    "Automatiseringen \"{alias}\" til Home Assistant 2024.10 eller nyere, dannet af Beo5-værktøjet.",
  "The automation \"{alias}\" has been saved in Home Assistant as {entity} and read back with {n} buttons.":
    "Automatiseringen \"{alias}\" er gemt i Home Assistant som {entity} og læst tilbage med {n} knapper.",
  "The automation \"{alias}\" must be updated before the buttons work. Without a connection the YAML can be copied under Home Assistant → HA buttons.":
    "Automatiseringen \"{alias}\" skal opdateres, før knapperne virker. Uden forbindelse kan YAML'en kopieres under Home Assistant → HA-knapper.",
  "The automation as YAML":
    "Automatiseringen som YAML",
  "The automation has been saved in automations.yaml, but Home Assistant has not loaded it. Check that configuration.yaml contains \"automation: !include automations.yaml\", and see the log under Settings → System → Logs.":
    "Automatiseringen er gemt i automations.yaml, men Home Assistant har ikke indlæst den. Kontrollér, at configuration.yaml indeholder \"automation: !include automations.yaml\", og se loggen under Indstillinger → System → Logfiler.",
  "The browser did not allow copying. Select the text and copy it yourself.":
    "Browseren tillod ikke kopiering. Markér teksten, og kopiér den selv.",
  "The button needs a caption.":
    "Knappen skal have en tekst.",
  "The buttons fill {pages} pages.":
    "Knapperne fylder {pages} sider.",
  "The code could not be sent: {error}":
    "Koden kunne ikke sendes: {error}",
  "The code has no timings to send.":
    "Koden har ingen tider at sende.",
  "The code is converted to a Broadlink packet (\"b64:…\") and sent with remote.send_command. Broadlink always transmits at its own carrier frequency (around 38 kHz).":
    "Koden omsættes til en Broadlink-pakke (\"b64:…\") og sendes med remote.send_command. Broadlink sender altid ved sin egen bærefrekvens (omkring 38 kHz).",
  "The code is sent as timings in microseconds with its own carrier frequency.":
    "Koden sendes som tider i mikrosekunder med sin egen bærefrekvens.",
  "The code is too long for a Broadlink packet.":
    "Koden er for lang til en Broadlink-pakke.",
  "The code will be NEC at 38 kHz, {code} (in ESPHome: address {address}, command {command}). It is chosen automatically and used in only one place in the design.":
    "Koden bliver NEC ved 38 kHz, {code} (i ESPHome: adresse {address}, kommando {command}). Den vælges automatisk og bruges kun ét sted i designet.",
  "The configuration format suggests that the Beo5 can send other manufacturers' codes at 38 kHz, but this has not been measured on a real remote, and the YAML has not been compiled with ESPHome here. Try one button before you make many.":
    "Konfigurationsformatet tyder på, at Beo5 kan sende andre fabrikaters koder ved 38 kHz, men det er ikke målt på en rigtig fjernbetjening, og YAML'en er ikke oversat med ESPHome her. Afprøv én knap, før du laver mange.",
  "The connection to Home Assistant was lost. Choose \"Connect\" to open it again.":
    "Forbindelsen til Home Assistant blev afbrudt. Vælg \"Forbind\" for at oprette den igen.",
  "The connection to Home Assistant was lost.":
    "Forbindelsen til Home Assistant blev afbrudt.",
  "The connection works, but the browser does not allow saving it; it must be entered again next time.":
    "Forbindelsen virker, men browseren tillader ikke at gemme den; den skal indtastes igen næste gang.",
  "The design has no HA buttons yet.":
    "Designet har ingen HA-knapper endnu.",
  "The event name must start with \"esphome.\"; the tool takes care of that.":
    "Hændelsens navn skal begynde med \"esphome.\"; det sørger værktøjet for.",
  "The existing zone \"{name}\"":
    "Den eksisterende zone \"{name}\"",
  "The guide fetches areas and entities from your Home Assistant and therefore needs a connection. Without one you can still put HA buttons on buttons one at a time and type the entity ID yourself.":
    "Guiden henter områder og enheder fra din Home Assistant og kræver derfor en forbindelse. Uden forbindelse kan du stadig lægge HA-knapper på knapperne én ad gangen og skrive enhedens id selv.",
  "The icon {icon} could not be fetched ({error}); the button was created without an icon.":
    "Ikonet {icon} kunne ikke hentes ({error}); knappen er oprettet uden ikon.",
  "The name of the HA button":
    "Navnet på HA-knappen",
  "The open zone \"{name}\"":
    "Den åbne zone \"{name}\"",
  "The other event data can also be used as a condition: zone, source, button, press and code.":
    "Hændelsens øvrige data kan også bruges som betingelse: zone, source, button, press og code.",
  "The previous automation with the same ID has been replaced.":
    "Den tidligere automatisering med samme id er erstattet.",
  "The receiver is active low (the norm for IR receiver modules)":
    "Modtageren er aktiv lav (det normale for IR-modtagermoduler)",
  "The remote sends a code that no device uses. An IR receiver running ESPHome recognises it and fires an event in Home Assistant. Choose what Home Assistant should then do; the tool writes the automation.":
    "Fjernbetjeningen sender en kode, som ingen apparater bruger. En IR-modtager med ESPHome genkender den og rejser en hændelse i Home Assistant. Vælg, hvad Home Assistant så skal gøre; værktøjet skriver automatiseringen.",
  "The room has been created":
    "Rummet er oprettet",
  "The tool is running from {origin}, so both http:// and https:// addresses for Home Assistant work.":
    "Værktøjet kører fra {origin}, så både http://- og https://-adresser til Home Assistant virker.",
  "The tool writes one automation that reacts to all HA buttons that have an action: one branch per button, selected by the button's code. Other automations are not touched.":
    "Værktøjet skriver én automatisering, der reagerer på alle HA-knapper med en handling: én gren pr. knap, valgt på knappens kode. Andre automatiseringer røres ikke.",
  "The user is not an administrator; sending will be refused.":
    "Brugeren er ikke administrator; afsendelse vil blive afvist.",
  "The user the access token belongs to is not an administrator in Home Assistant. Only administrators can save automations. Use a token from an administrator user, or copy the YAML.":
    "Brugeren, adgangsnøglen tilhører, er ikke administrator i Home Assistant. Kun administratorer kan gemme automatiseringer. Brug en nøgle fra en administratorbruger, eller kopiér YAML'en.",
  "The zone \"{zone}\" now has the source \"{source}\" with {n} HA button.":
    "Zonen \"{zone}\" har fået kilden \"{source}\" med {n} HA-knap.",
  "The zone \"{zone}\" now has the source \"{source}\" with {n} HA buttons.":
    "Zonen \"{zone}\" har fået kilden \"{source}\" med {n} HA-knapper.",
  "There is no connection to Home Assistant.":
    "Der er ingen forbindelse til Home Assistant.",
  "There was no answer from {host}. Check the address and the port (normally 8123), that Home Assistant is running, and that this computer is on the same network. With an https address the certificate must be valid in this browser.":
    "Der kom intet svar fra {host}. Kontrollér adressen og porten (normalt 8123), at Home Assistant kører, og at denne computer er på samme netværk. Ved en https-adresse skal certifikatet være gyldigt i denne browser.",
  "This page was loaded over HTTPS, and browsers do not let an HTTPS page open an unencrypted connection to {host}. Use Home Assistant’s https address, for example your Nabu Casa address. Without a connection you can still copy the YAML and paste it into Home Assistant yourself.":
    "Denne side er hentet over HTTPS, og browsere tillader ikke en HTTPS-side at åbne en ukrypteret forbindelse til {host}. Brug Home Assistants https-adresse, fx din Nabu Casa-adresse. Uden forbindelse kan du stadig kopiere YAML'en og sætte den ind i Home Assistant selv.",
  "To write the automation directly: this page’s address ({origin}) under \"CORS allowed origins\" in Home Assistant (Settings → System → Network → HTTP server; older versions: http: cors_allowed_origins: in configuration.yaml).":
    "For at skrive automatiseringen direkte: denne sides adresse ({origin}) under \"CORS allowed origins\" i Home Assistant (Indstillinger → System → Netværk → HTTP-server; ældre udgaver: http: cors_allowed_origins: i configuration.yaml).",
  "Transmitter pin":
    "Senderens ben",
  "Trigger in Home Assistant":
    "Udløs i Home Assistant",
  "Trigger in Home Assistant…":
    "Udløs i Home Assistant…",
  "Type an ID such as light.living_room.":
    "Skriv et id som light.stue.",
  "Unlock":
    "Lås op",
  "Up/down (toggle)":
    "Op/ned (skift)",
  "Update the automation \"{alias}\" in Home Assistant now, so the buttons work?":
    "Skal automatiseringen \"{alias}\" i Home Assistant opdateres nu, så knapperne virker?",
  "Waiting for Home Assistant to reload the automation …":
    "Venter på, at Home Assistant genindlæser automatiseringen …",
  "Warning: what Home Assistant loaded is not exactly what was sent. Open the automation in Home Assistant and check it.":
    "Advarsel: det, Home Assistant har indlæst, er ikke helt det samme som det sendte. Åbn automatiseringen i Home Assistant og kontrollér den.",
  "What it takes":
    "Det kræver",
  "What should \"{name}\" do in Home Assistant?":
    "Hvad skal \"{name}\" gøre i Home Assistant?",
  "With a connection (the \"Test codes\" tab) the tool can send the automation directly. Otherwise copy the YAML below.":
    "Med en forbindelse (fanen \"Afprøv koder\") kan værktøjet sende automatiseringen direkte. Ellers kopiér YAML'en nedenfor.",
  "With a connection to your own Home Assistant, a code can be sent through an IR blaster so you can see whether the device reacts before the remote is programmed. It is optional; the rest of the tool works without it.":
    "Med en forbindelse til din egen Home Assistant kan en kode sendes gennem en IR-sender, så du kan se, om apparatet reagerer, før fjernbetjeningen programmeres. Det er valgfrit; resten af værktøjet virker uden.",
  "Without a connection to Home Assistant, type the entity ID; the actions follow the type before the dot.":
    "Uden forbindelse til Home Assistant skrives enhedens id; handlingerne følger typen foran punktummet.",
  "Without action:":
    "Uden handling:",
  "Write received codes to the ESPHome log":
    "Skriv modtagne koder i ESPHome-loggen",
  "You can still copy the YAML and paste it into Home Assistant yourself.":
    "Du kan stadig kopiere YAML'en og indsætte den i Home Assistant selv.",
  "a 38 kHz IR receiver module (e.g. TSOP38238 or VS1838B) on an ESP32 or ESP8266 board running ESPHome, placed in line of sight of the remote. ":
    "et 38 kHz IR-modtagermodul (fx TSOP38238 eller VS1838B) på et ESP32- eller ESP8266-kort med ESPHome, placeret i frit sigte fra fjernbetjeningen. ",
  "duplicate":
    "dublet",
  "e.g. Living room lights":
    "fx Lys i stuen",
  "entity ID, e.g. light.living_room":
    "enhedens id, fx light.stue",
  "no action":
    "ingen handling",
  "search by name, e.g. Living room ceiling light":
    "søg på navn, fx Loftlampe stue",
  "shows received NEC codes in the log; can be removed once it works":
    "viser modtagne NEC-koder i loggen; kan fjernes, når det virker",
  "spread over {pages} pages ({per} per page)":
    "fordelt på {pages} sider ({per} pr. side)",
  "the area {area}":
    "området {area}",
  "the button \"{name}\" in the submenu \"{menu}\"":
    "knappen \"{name}\" i undermenuen \"{menu}\"",
  "the button \"{name}\"":
    "knappen \"{name}\"",
  "the key {name}":
    "tasten {name}",
  "this page's address":
    "denne sides adresse",
  "when the source is selected":
    "ved valg af kilden",
  "{code} = {name}: no action chosen; the button is not included.":
    "{code} = {name}: ingen handling valgt; knappen er ikke med.",
  "{host} answers ordinary requests, but the WebSocket connection to /api/websocket was refused. This typically happens behind a reverse proxy that does not forward WebSocket, or if the address is not a Home Assistant.":
    "{host} svarer på almindelige forespørgsler, men WebSocket-forbindelsen til /api/websocket blev afvist. Det sker typisk bag en omvendt proxy, der ikke videresender WebSocket, eller hvis adressen ikke er en Home Assistant.",
  "{id} does not exist in Home Assistant right now, but can be used anyway.":
    "{id} findes ikke i Home Assistant lige nu, men kan bruges alligevel.",
  "{id}: the entity has no icon of its own; {icon} is a guess based on its type.":
    "{id}: enheden har ikke sit eget ikon; {icon} er et skøn ud fra typen.",
  "{id}: the entity has no icon.":
    "{id}: enheden har ikke noget ikon.",
  "{id}: the entity's own icon is {icon}.":
    "{id}: enhedens eget ikon er {icon}.",
  "{label} must be a number from {min} to {max}.":
    "{label} skal være et tal fra {min} til {max}.",
  "{name} (unavailable)":
    "{name} (ikke tilgængelig)",
  "{n} caption is too long for the button and should be shortened.":
    "{n} tekst er for lang til knappen og bør forkortes.",
  "{n} captions are too long for the button and should be shortened.":
    "{n} tekster er for lange til knappen og bør forkortes.",
  "{n} characters; at most {max} fit on the button.":
    "{n} tegn; højst {max} kan ses på knappen.",
  "{n} code appears in more than one place (e.g. after \"Duplicate\"). Home Assistant cannot tell them apart, and the YAML only uses the first place.":
    "{n} kode står mere end ét sted (fx efter \"Dublér\"). Home Assistant kan ikke skelne dem, og YAML'en bruger kun det første sted.",
  "{n} codes appear in more than one place (e.g. after \"Duplicate\"). Home Assistant cannot tell them apart, and the YAML only uses the first place.":
    "{n} koder står mere end ét sted (fx efter \"Dublér\"). Home Assistant kan ikke skelne dem, og YAML'en bruger kun det første sted.",
  "{n} of {total} HA buttons have an action and are included.":
    "{n} af {total} HA-knapper har en handling og kommer med.",
};
