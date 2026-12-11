# DADO — Plan it. Do it.

## 1. Cilj aplikacije

Implementirati DADO, privatnu, jednostavnu i interaktivnu aplikaciju za praćenje svakodnevnih obaveza, prilagođenu korišćenju na telefonima i tabletima.

Aplikacija treba da podstiče stvaranje dobrih navika, samostalnost, odgovornost i organizaciju kroz jednostavan, zabavan i vizuelno privlačan korisnički interfejs.

Aplikacija je inicijalno namenjena Danilu i njegovoj porodici, ali arhitektura treba da omogući buduće proširenje.

## 2. Tehnološki zahtevi

### Frontend

- React.
- TypeScript.
- Vite.
- Tailwind CSS.
- TanStack Query za upravljanje serverskim stanjem.
- Zod za validaciju podataka.
- Recharts za grafikone i statistiku.
- IndexedDB za lokalno čuvanje podataka.
- pnpm kao package manager.

### Backend i infrastruktura

- Supabase PostgreSQL.
- Supabase Auth.
- Supabase Realtime.
- Supabase Edge Functions.
- Supabase Cron.
- Supabase Row Level Security (RLS).
- Web Push API.
- VAPID autentifikacija.

### Opšti zahtevi

- PWA (Progressive Web App).
- Responsive dizajn prilagođen telefonima i tabletima.
- Podrška za portrait i landscape režim.
- Real-time sinhronizacija podataka između uređaja.
- Automatsko čuvanje promena.
- Offline režim.
- Pristup preko interneta.
- Bez korišćenja Tailscale-a ili VPN-a.
- Bez potrebe za lokalnim serverom u produkciji.
- Odvojeno development i production okruženje.

## 3. Autentifikacija i bezbednost

### 3.1. Korisnički pristup

Korišćenje aplikacije ne zahteva klasičan login, unos email adrese ili lozinke.

Prilikom prvog pokretanja aplikacije:

1. Automatski se kreira anonimna sesija preko Supabase Anonymous Auth.
2. Korisnik unosi privatni kod za povezivanje uređaja.
3. Nakon validacije koda, uređaj dobija pristup zajedničkim podacima.
4. Sesija se lokalno čuva.
5. Prilikom narednih pokretanja nije potrebno ponovo unositi kod.
6. Svi autorizovani uređaji automatski sinhronizuju podatke.

Samo poznavanje URL adrese aplikacije ne omogućava pristup podacima.

Ukoliko uređaj izgubi lokalnu sesiju, potrebno je ponovo izvršiti povezivanje.

### 3.2. Device Pairing

Administrator može:

- Generisati jednokratni kod za povezivanje novog uređaja.
- Pregledati listu povezanih uređaja.
- Dodeliti naziv uređaju.
- Preimenovati uređaj.
- Pregledati vreme poslednje aktivnosti.
- Ukloniti uređaj i opozvati njegov pristup podacima.
- Generisati novi kod za povezivanje.

Pravila povezivanja:

- Nasumično generisan šestocifreni numerički kod.
- Kod važi pet minuta.
- Kod je jednokratan.
- Maksimalno pet neuspešnih pokušaja po pairing challenge-u.
- Dodatni rate limiting prema sesiji i IP adresi.
- Serverska validacija.
- Atomska validacija i iskorišćavanje koda.
- Bezbedno čuvanje kodova korišćenjem keyed hash mehanizma.
- Svaki povezani uređaj ima sopstveni identitet.
- Opoziv pristupa mora biti sproveden na nivou baze podataka.

### 3.3. Administratorski pristup

- Posebna login stranica za administratora.
- Autentifikacija preko Supabase Auth.
- Prijavljivanje email adresom i lozinkom.
- Verifikovana email adresa.
- Minimalna dužina lozinke od 12 karaktera.
- Podrška za resetovanje lozinke.
- TOTP dvofaktorska autentifikacija (2FA).
- Obavezan 2FA za administratore u produkciji.
- Podrška za Logout.
- Onemogućiti javnu registraciju administratorskih naloga.
- Administratorska prava proveravati na nivou baze i backend funkcija.
- Administratorske uloge ne smeju biti dodeljivane kroz client-controlled metadata.

### 3.4. Zaštita podataka

- Supabase Row Level Security na svim relevantnim tabelama.
- Anonimna autentifikacija sama po sebi ne daje pristup podacima.
- Samo autorizovani i povezani uređaji mogu pristupiti obavezama.
- Korisnički uređaji mogu čitati obaveze i menjati stanje izvršenosti dozvoljenih obaveza.
- Samo administrator može upravljati obavezama, statusima dana, uređajima, notifikacijama i podešavanjima.
- Validacija pairing koda preko zaštićenih serverskih funkcija.
- HTTPS komunikacija.
- Rate limiting za osetljive operacije.
- Supabase Service Role ključ nikada ne sme biti dostupan na frontendu.
- Privatni VAPID ključ nikada ne sme biti dostupan na frontendu.
- Evidencija administratorskih aktivnosti.
- Eksplicitno definisani Auth redirect URL-ovi.
- CAPTCHA ili odgovarajuća zaštita od zloupotrebe anonimne autentifikacije.
- Onemogućiti neiskorišćene Auth providere.

## 4. Korisnički režim

Nakon jednokratnog povezivanja uređaja, korisnik odmah nakon otvaranja aplikacije vidi nedeljni pregled obaveza.

### 4.1. Nedeljni pregled

Obaveze se prikazuju u tabeli, gde redovi predstavljaju obaveze, a kolone dane u nedelji.

| Obaveza | 01.12 | 02.12 | 03.12 | 04.12 | 05.12 | 06.12 | 07.12 |
|---|---|---|---|---|---|---|---|
| 🛏️ Namesti krevet | ✅ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ |
| 👕 Obuci se | ✅ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ |
| 🪥 Operi zube | ✅ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ |
| 🧹 Sredi sobu | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ |

### 4.2. Funkcionalnosti

- Označavanje obaveza kao završenih.
- Poništavanje statusa završene obaveze.
- Automatsko čuvanje promena.
- Real-time sinhronizacija između uređaja.
- Navigacija između nedelja.
- Dugme za povratak na trenutnu nedelju.
- Vizuelno isticanje trenutnog dana.
- Prikaz procenta završenih dnevnih obaveza.
- Prikaz procenta završenih nedeljnih obaveza.
- Progress bar za praćenje napretka.
- Zamrznuta prva kolona tabele prilikom horizontalnog skrolovanja.
- Veliki checkbox elementi prilagođeni dodiru.
- Animacija nakon završavanja svih dnevnih obaveza.
- Indikator internet konekcije.
- Indikator statusa sinhronizacije.
- Prikaz dana sa posebnim statusom.

### 4.3. Dnevni pregled

Pored nedeljnog pregleda omogućiti jednostavan pregled trenutnog dana, posebno prilagođen manjim ekranima.

Dnevni pregled sadrži:

- Trenutni datum.
- DADO maskotu.
- Listu današnjih obaveza.
- Broj završenih i preostalih obaveza.
- Progress bar.
- Motivacionu poruku.
- Status uspešno završenog dana.

Klikom na push notifikaciju otvara se odgovarajući dnevni pregled.

## 5. Administratorski režim

Posebna sekcija zaštićena autentifikacijom preko Supabase Auth.

### 5.1. Upravljanje obavezama

- Dodavanje novih obaveza.
- Izmena postojećih obaveza.
- Brisanje i arhiviranje obaveza.
- Promena redosleda prikazivanja.
- Aktiviranje i deaktiviranje obaveza.
- Dodeljivanje ikonice ili emodžija svakoj obavezi.
- Definisanje dana u kojima se obaveza izvršava.
- Ručna korekcija statusa izvršenosti obaveza.
- Pregled istorije izvršavanja pojedinačne obaveze.

Arhiviranje i izmena obaveza ne smeju narušiti istorijske rezultate.

### 5.2. Statistika i analitika

Administratorski dashboard treba da sadrži:

- Dnevni pregled.
- Nedeljni pregled.
- Mesečni pregled.
- Godišnji pregled.
- Procenat uspešno završenih obaveza.
- Broj završenih i nezavršenih obaveza.
- Statistiku za svaku pojedinačnu obavezu.
- Grafikone napretka kroz vreme.
- Istoriju izvršavanja obaveza.
- Poređenje rezultata između nedelja.
- Kalendarski pregled aktivnosti (Activity Heatmap).
- Broj uspešno završenih dana.
- Trenutni i najduži streak.
- Pregled dana sa posebnim statusom.

Statistika ne sme uključivati dane sa statusom „Kod Oca“, buduće dane ili obaveze koje nisu bile planirane za posmatrani period.

### 5.3. Status dana — „Kod Oca“

Administrator može pojedinačnom danu ili rasponu datuma dodeliti status „Kod Oca“.

Za takve dane:

- Kolona je vizuelno izdvojena drugom bojom.
- Prikazuje se oznaka „Kod Oca“.
- Checkbox elementi su onemogućeni.
- Izvršavanje obaveza nije moguće.
- Dan se ne računa u statistiku uspešnosti.
- Dan ne prekida niz uspešno završenih dana.
- Ne šalju se zakazani podsetnici.
- Ne šalju se čestitke za završavanje obaveza.
- Administrator može naknadno ukloniti status.
- Zabrana izvršavanja obaveza mora biti implementirana i na nivou baze podataka.

Postojeći istorijski zapisi ne smeju se automatski brisati prilikom promene statusa dana.

### 5.4. Upravljanje uređajima

Posebna sekcija **Devices** koja omogućava:

- Pregled povezanih uređaja.
- Generisanje koda za povezivanje.
- Preimenovanje uređaja.
- Pregled poslednje aktivnosti.
- Pregled statusa uređaja.
- Pregled statusa push notifikacija.
- Slanje testne notifikacije.
- Deaktiviranje notifikacija za pojedinačni uređaj.
- Opoziv pristupa uređaju.

### 5.5. Upravljanje notifikacijama

Posebna sekcija **Notifications** koja omogućava:

- Upravljanje zakazanim notifikacijama.
- Upravljanje pametnim notifikacijama.
- Upravljanje automatskim čestitkama.
- Upravljanje šablonima poruka.
- Izbor ciljanih uređaja.
- Pregled istorije slanja.
- Slanje testnih notifikacija.

Detaljna funkcionalnost definisana je u tačkama 12 i 13.

## 6. Struktura baze podataka

Predložene Supabase tabele:

| Tabela | Namena |
|---|---|
| households | Zajednički prostor sa podacima |
| household_members | Autorizovani korisnici i njihove uloge |
| profiles | Korisnički i administratorski profili |
| tasks | Definicije obaveza |
| task_schedules | Raspored i pravila izvršavanja obaveza |
| task_completions | Evidencija izvršavanja obaveza po datumima |
| day_statuses | Posebni statusi dana |
| devices | Povezani uređaji |
| pairing_codes | Jednokratni kodovi za povezivanje |
| settings | Podešavanja aplikacije |
| audit_logs | Evidencija administratorskih aktivnosti |
| achievements | Definicije dostignuća |
| user_achievements | Ostvarena dostignuća |
| notification_schedules | Konfiguracija notifikacija |
| notification_subscriptions | Web Push pretplate uređaja |
| notification_preferences | Podešavanja notifikacija |
| notification_templates | Šabloni poruka |
| notification_logs | Istorija slanja notifikacija |
| notification_outbox | Pouzdan red događaja za slanje notifikacija |

### 6.1. Pravila baze podataka

- Svaka obaveza može imati samo jedan zapis o izvršenosti za određeni datum i korisnika.
- Sve relevantne podatke povezati sa household entitetom.
- Obezbediti izolaciju podataka između domaćinstava.
- Implementirati odgovarajuće foreign key relacije.
- Implementirati indekse i jedinstvena ograničenja.
- Implementirati RLS politike.
- Arhiviranje obaveza ne sme uticati na istorijske rezultate.
- Sačuvati istorijsku primenljivost rasporeda obaveza.
- Koristiti soft delete gde je potrebno.
- Sprečiti dupliranje podataka.
- Vremenske oznake čuvati u UTC formatu.
- Lokalne kalendarske datume i dnevna pravila računati prema vremenskoj zoni Europe/Belgrade.

### 6.2. Migracije

- Sve migracije čuvati u `supabase/migrations/`.
- Sve promene strukture baze moraju biti reproduktivne.
- Migracije prvo validirati lokalno.
- Development seed podatke odvojiti od produkcionih migracija.
- Ne primenjivati produkcione migracije bez odobrenja vlasnika projekta.

## 7. PWA funkcionalnosti

- Instalacija aplikacije na Android i iOS uređajima.
- Instalacija na telefonima i tabletima.
- Pokretanje u standalone režimu, bez elemenata browsera.
- Web App Manifest.
- Service Worker.
- Podrška za offline korišćenje.
- Lokalno čuvanje podataka preko IndexedDB.
- Lokalni red promena koje čekaju sinhronizaciju.
- Automatska sinhronizacija nakon ponovnog povezivanja.
- Sprečavanje dupliranja podataka.
- Definisanje determinističkog pravila za rešavanje konflikata između uređaja.
- Ponovna validacija pristupa uređaja nakon povezivanja na internet.
- Odbacivanje neautorizovanih ili više nedozvoljenih offline promena.
- Čišćenje lokalnih podataka nakon utvrđenog opoziva pristupa.
- Automatsko ažuriranje aplikacije.
- Dugme za ručno osvežavanje aplikacije.
- Prilagođena ikonica.
- Splash screen.
- Podrška za Web Push notifikacije.

Offline režim ne sme zaobići serverska pravila autorizacije. Opoziv pristupa uređaju koji je offline može biti potvrđen tek nakon njegovog ponovnog povezivanja.

## 8. Dizajn i vizuelni identitet

**Naziv:** DADO

**Slogan:** Plan it. Do it.

**Maskota:** DADO karakter inspirisan BFDI stilom, u obliku animirane liste obaveza.

**Logo:** Koristiti postojeći logo iz `assets/dado-logo.png`.

### 8.1. Vizuelni identitet

- Ljubičasta kao primarna boja.
- Zelena za završene obaveze.
- Žuta za nagrade i dostignuća.
- Neutralne boje za neaktivne elemente.
- Posebna boja za dane sa statusom „Kod Oca“.
- Veliki checkbox elementi prilagođeni dodiru.
- Zaobljeni elementi.
- Zabavne i suptilne animacije.
- Svetla i tamna tema.
- Jednostavan i intuitivan interfejs prilagođen deci.
- Podrška za portrait i landscape režim.
- Mobile-first pristup.
- Korisnički interfejs na srpskom jeziku.
- Jasna i čitljiva tipografija.

### 8.2. DADO maskota

Maskota treba da bude prisutna kroz različite delove aplikacije:

- Početni ekran.
- Dnevni pregled obaveza.
- Loading ekran.
- Empty state.
- Offline state.
- Motivacione poruke.
- Proslava uspešno završenog dana.
- Prikaz dostignuća.

Maskota treba da reaguje na napredak korisnika i da ima različite pozitivne izraze.

## 9. Gamifikacija

- DADO maskota reaguje na završavanje obaveza.
- Konfete nakon završavanja svih dnevnih obaveza.
- Zlatne zvezdice za uspešno završene dane.
- Niz uspešnih dana (streak).
- Prikaz trenutnog i najdužeg streak-a.
- Dani sa statusom „Kod Oca“ ne prekidaju niz.
- Dani bez planiranih obaveza ne prekidaju niz.
- Nedeljna dostignuća.
- Pozitivne motivacione poruke.
- Različiti izrazi i animacije DADO maskote u zavisnosti od napretka.
- Vizuelni prikaz uspešno završenih dana.

### 9.1. Predložena dostignuća

| Dostignuće | Uslov |
|---|---|
| Prva zvezdica ⭐ | Prvi uspešno završen dan |
| Sjajan početak 🚀 | Tri uspešno završena dana |
| Super nedelja 🏆 | Sedam uzastopnih planiranih dana |
| Majstor obaveza 🥇 | Četrnaest uzastopnih planiranih dana |
| DADO šampion 👑 | Trideset uzastopnih planiranih dana |
| 100 obaveza 🎯 | Ukupno 100 završenih obaveza |

Gamifikacija treba da bude pozitivna i motivaciona, bez kažnjavanja korisnika, negativnih poruka ili stvaranja pritiska.

## 10. Deployment i Supabase konfiguracija

### 10.1. Vlasništvo i okruženja

- Vlasnik projekta: Dušan Milenković.
- Supabase organizacija: privatna organizacija vlasnika projekta.
- Development: lokalni Supabase preko Supabase CLI i Docker-a.
- Production: poseban Supabase Cloud projekat.
- Predloženi naziv produkcionog projekta: `dado-production`.
- Region: Evropa, po mogućnosti Frankfurt.
- Development i production konfiguracije moraju biti odvojene.

Lokalna implementacija ne sme biti blokirana nedostatkom produkcionih kredencijala.

### 10.2. Hosting

- Frontend: Vercel.
- Backend i baza podataka: Supabase.
- Private GitHub repository.
- HTTPS pristup sa svih uređaja.
- Inicijalno koristiti Vercel HTTPS domen.
- Custom domain može biti dodat naknadno.
- Centralizovani podaci bez potrebe za lokalnim serverom, VPN-om ili Tailscale-om.
- Inicijalno koristiti Supabase Free plan, ukoliko zadovoljava operativne zahteve.

Pre produkcije proveriti ograničenja besplatnih paketa, posebno pouzdanost schedulera, dostupnost projekta, backup i uslove korišćenja.

### 10.3. Initial provisioning

Aplikacija inicijalno podržava jedno domaćinstvo i jednog korisnika za praćenje obaveza.

- Household: DADO.
- Korisnik: Danilo.
- Inicijalni administrator: Dušan Milenković.

Implementirati idempotentni bootstrap proces koji:

1. Kreira inicijalno domaćinstvo.
2. Povezuje prethodno autorizovani administratorski nalog.
3. Kreira Danilov profil.
4. Kreira podrazumevana podešavanja.
5. Kreira podrazumevane notifikacije.
6. Proverava administratorske dozvole.

Administrator se kreira ručno kroz Supabase Dashboard ili autorizovani serverski provisioning script.

Bootstrap proces ne sme sadržati hardkodovane kredencijale ili automatski dodeljivati administratorska prava proizvoljnim korisnicima.

### 10.4. Environment variables

Frontend:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_VAPID_PUBLIC_KEY`
- `VITE_APP_NAME`
- `VITE_APP_URL`

Server-side secrets:

- Supabase server-side credentials.
- `VAPID_PRIVATE_KEY`
- `VAPID_PUBLIC_KEY`
- `VAPID_SUBJECT`
- `PAIRING_CODE_SECRET`
- Scheduler invocation secrets, ukoliko su potrebni.

Kreirati `.env.example` sa nazivima promenljivih i bezbednim placeholder vrednostima.

Produkcione kredencijale čuvati kroz Vercel i Supabase secret management.

### 10.5. Backup i monitoring

- Dokumentovan backup i restore proces.
- Nedeljni enkriptovani backup baze.
- Backup pre destruktivnih migracija.
- Čuvanje backup-a izvan produkcionog Supabase projekta.
- Periodično testiranje vraćanja podataka.
- Monitoring autentifikacije.
- Monitoring neuspešnih pairing pokušaja.
- Monitoring administratorskih aktivnosti.
- Monitoring Edge Functions.
- Monitoring schedulera.
- Monitoring push notifikacija.
- Monitoring database i Realtime grešaka.

Logovi ne smeju sadržati lozinke, pristupne tokene, pairing kodove, privatne ključeve ili nepotrebne lične podatke.

## 11. Faze implementacije

### Faza 1 — Osnova aplikacije

- Inicijalizacija projekta.
- Konfiguracija React, TypeScript, Vite i Tailwind CSS.
- Konfiguracija Supabase CLI.
- Lokalno development okruženje.
- Kreiranje baze podataka i migracija.
- Implementacija RLS politika.
- Bootstrap proces.
- Environment variables.

### Faza 2 — Autentifikacija i bezbednost

- Anonymous Auth.
- Admin Auth.
- TOTP MFA.
- Device Pairing.
- Upravljanje uređajima.
- Opoziv pristupa.
- Testiranje pristupa i bezbednosnih politika.

### Faza 3 — Korisnički interfejs

- Nedeljna tabela obaveza.
- Dnevni pregled.
- Checkbox elementi.
- Navigacija između nedelja.
- Real-time sinhronizacija.
- Progress bar.
- Responsive dizajn.

### Faza 4 — Administratorski dashboard

- Upravljanje obavezama.
- Upravljanje statusima dana.
- Upravljanje uređajima.
- Statistika i grafikoni.
- Activity Heatmap.
- Istorijski pregled.

### Faza 5 — PWA i offline režim

- Web App Manifest.
- Service Worker.
- IndexedDB.
- Offline sinhronizacija.
- Rešavanje konflikata.
- Instalacija na telefonima i tabletima.
- Automatsko ažuriranje aplikacije.

### Faza 6 — Vizuelni identitet i gamifikacija

- Integracija DADO maskote i logotipa iz `assets/dado-logo.png`.
- Zvezdice i dostignuća.
- Streak sistem.
- Motivacione poruke.
- Animacije.
- Svetla i tamna tema.

### Faza 7 — Push Notifications & Smart Scheduler

- Web Push infrastruktura.
- VAPID autentifikacija.
- Registracija push pretplata.
- Supabase Edge Functions.
- Supabase Cron.
- Notification Scheduler.
- Smart Notifications.
- Notification Templates.
- Notification History.
- Večernji podsetnik u 21:00.
- Daily Completion Celebration.
- Testne notifikacije.

### Faza 8 — Testiranje i deployment

- Unit testovi.
- Integration testovi.
- E2E testovi.
- Testiranje RLS politika i neautorizovanog pristupa.
- Testiranje opoziva pristupa uređajima.
- Testiranje sinhronizacije između više uređaja.
- Testiranje offline režima.
- Testiranje schedulera.
- Testiranje push notifikacija.
- Testiranje automatskih čestitki.
- Testiranje na Android i iOS uređajima.
- Security review.
- Production deployment nakon odobrenja vlasnika.

## 12. Push Notifications & Smart Notification Scheduler

Implementirati sistem pametnih push notifikacija za podsećanje korisnika na svakodnevne obaveze, sa mogućnošću zakazivanja, konfiguracije i upravljanja notifikacijama kroz administratorski dashboard.

Sistem mora funkcionisati nezavisno od toga da li je aplikacija trenutno otvorena, bez potrebe za lokalnim serverom ili uključenim računarom.

### 12.1. Korisničke notifikacije

- Podrška za push notifikacije na telefonima i tabletima.
- Prikaz notifikacija kada je aplikacija zatvorena, minimizovana ili je uređaj zaključan, na podržanim uređajima.
- Zahtev za dozvolu nakon uspešnog povezivanja uređaja, kroz korisničku akciju.
- Klikom na notifikaciju otvara se odgovarajući dnevni pregled.
- Korišćenje DADO logotipa kao ikonice notifikacije.
- Sinhronizacija notifikacija sa trenutnim stanjem obaveza.
- Mogućnost uključivanja i isključivanja notifikacija na pojedinačnom uređaju.
- Obnavljanje push pretplate kada je potrebno i tehnički moguće.

### 12.2. Notification Scheduler

U administratorskom dashboardu dodati posebnu sekciju **Notifications**.

Administrator može:

- Kreirati novu zakazanu notifikaciju.
- Definisati naslov i sadržaj poruke.
- Izabrati vreme slanja.
- Izabrati dane u nedelji.
- Definisati jednokratno ili ponavljajuće slanje.
- Definisati datum početka i završetka ponavljanja.
- Izabrati sve ili pojedinačne povezane uređaje.
- Definisati uslove za slanje notifikacije.
- Aktivirati i deaktivirati zakazane notifikacije.
- Izmeniti ili obrisati notifikaciju.
- Pregledati izgled notifikacije pre slanja (Live Preview).
- Poslati testnu notifikaciju.
- Pregledati vreme sledećeg zakazanog slanja.
- Pregledati istoriju slanja i eventualne greške.

### 12.3. Smart Notifications

Implementirati pametne notifikacije koje se šalju na osnovu trenutnog stanja obaveza, statusa dana i konfiguracije Notification Schedulera.

Administrator može definisati sledeće uslove:

- Uvek u zakazano vreme.
- Samo ako postoje nezavršene obaveze.
- Samo ako nijedna obaveza nije završena.
- Samo ako su sve obaveze završene.
- Odmah nakon završavanja svih dnevnih obaveza.

Dani sa statusom „Kod Oca“ automatski se izuzimaju iz slanja zakazanih podsetnika.

Neposredno pre slanja notifikacije sistem mora proveriti:

1. Da li je zakazana notifikacija aktivna.
2. Da li trenutni dan ima status „Kod Oca“.
3. Da li postoje obaveze predviđene za trenutni dan.
4. Koliko obaveza je završeno.
5. Koliko obaveza je preostalo.
6. Da li su ispunjeni definisani uslovi za slanje.
7. Da li je notifikacija već poslata za predviđeni termin.
8. Da li ciljani uređaj ima aktivnu push pretplatu.
9. Da li ciljani uređaj i dalje ima autorizovan pristup aplikaciji.

Stanje obaveza mora se proveravati direktno iz Supabase baze neposredno pre slanja.

### 12.4. Podrazumevane notifikacije

| Vreme | Naslov | Poruka | Status |
|---|---|---|---|
| 08:00 | Dobro jutro! ☀️ | Spreman za novi dan i nove obaveze? | Neaktivna |
| 16:00 | Kako napreduješ? 🚀 | Proveri koje obaveze su ti još ostale. | Neaktivna |
| 21:00 | Vreme za proveru! 📋 | Da li si završio i popunio svoje obaveze? | Aktivna |
| Nakon završavanja svih obaveza | Bravo, Danilo! 🎉 | Završio si sve današnje obaveze. Ponosni smo na tebe! ❤️ | Aktivna |

Podrazumevano aktivirati Evening Reminder i Daily Completion Celebration.

### 12.5. Evening Reminder

- **Naziv:** Evening Reminder.
- **Naslov:** DADO — Vreme za proveru! 📋
- **Poruka:** Da li si završio i popunio svoje obaveze?
- **Vreme:** 21:00.
- **Ponavljanje:** Svakog dana.
- **Vremenska zona:** Europe/Belgrade.
- **Uslov:** Postoje nezavršene dnevne obaveze.
- **Uređaji:** Svi autorizovani uređaji sa aktivnim notifikacijama.
- **Podrazumevani status:** Aktivna.

Notifikaciju preskočiti:

- Kada dan ima status „Kod Oca“.
- Kada nema planiranih obaveza.
- Kada su sve dnevne obaveze završene.
- Kada je notifikacija deaktivirana.
- Kada uređaj nema autorizovan pristup.

Primer ponašanja:

| Dan | Završene obaveze | Podsetnik u 21:00 |
|---|---|---|
| Ponedeljak | 8/8 | Ne |
| Utorak | 5/8 | Da |
| Sreda | 0/8 | Da |
| Četvrtak | 7/8 | Da |
| Petak | 8/8 | Ne |
| Subota | Kod Oca | Ne |
| Nedelja | Kod Oca | Ne |

### 12.6. Dinamičke i personalizovane notifikacije

Omogućiti korišćenje dinamičkih parametara u naslovu i sadržaju notifikacije.

| Parametar | Namena |
|---|---|
| `{{name}}` | Ime korisnika |
| `{{total_tasks}}` | Ukupan broj dnevnih obaveza |
| `{{completed_tasks}}` | Broj završenih obaveza |
| `{{remaining_tasks}}` | Broj preostalih obaveza |
| `{{completion_percentage}}` | Procenat završenih obaveza |
| `{{streak}}` | Broj uzastopnih uspešnih dana |
| `{{date}}` | Trenutni datum |
| `{{day_name}}` | Naziv trenutnog dana |

Primer šablona:

**Naslov:**

Hej, {{name}}! 👋

**Poruka:**

Danas si završio {{completed_tasks}} od {{total_tasks}} obaveza. Preostalo ti je još {{remaining_tasks}}. Hajde da završimo dan sa svim zelenim kvačicama! 💪

Administrator može kreirati, menjati i pregledati personalizovane šablone notifikacija.

Poruke treba da budu pozitivne, motivacione i prilagođene deci, bez negativnog tona ili stvaranja pritiska.

### 12.7. Notification History

U administratorskom dashboardu omogućiti pregled istorije notifikacija.

Tabela treba da sadrži:

- Naziv notifikacije.
- Naslov i sadržaj poslate poruke.
- Zakazano vreme.
- Vreme izvršavanja.
- Ciljani uređaj.
- Status slanja.
- Razlog preskakanja ili greške.
- Broj pokušaja slanja.

Podržani statusi:

| Status | Značenje |
|---|---|
| Scheduled | Zakazana |
| Processing | Obrada u toku |
| Sent | Prihvaćena od strane push servisa |
| Failed | Neuspešno slanje |
| Skipped | Preskočena |
| Cancelled | Otkazana |

Mogući razlozi preskakanja:

- Sve obaveze su završene.
- Dan ima status „Kod Oca“.
- Nema planiranih obaveza.
- Notifikacija je deaktivirana.
- Uslov za slanje nije ispunjen.
- Uređaj nema aktivnu push pretplatu.
- Pristup uređaja je opozvan.
- Notifikacija je već poslata.
- Notifikacija više nije vremenski relevantna.

Omogućiti filtriranje istorije prema datumu, statusu, uređaju i tipu notifikacije.

Status Sent ne predstavlja garanciju da je korisnik video ili primio notifikaciju na uređaju.

### 12.8. Tehnička implementacija

Koristiti:

- Web Push API.
- Push API.
- Notifications API.
- Service Worker.
- VAPID autentifikaciju.
- Supabase Edge Functions.
- Supabase Cron.
- Supabase Database.

Supabase Cron treba da pokreće Notification Scheduler svakog minuta.

Scheduler treba da:

1. Pronađe aktivne notifikacije predviđene za slanje.
2. Proveri lokalno vreme i vremensku zonu.
3. Proveri status trenutnog dana.
4. Preuzme trenutno stanje obaveza.
5. Validira uslove za slanje.
6. Generiše personalizovani sadržaj poruke.
7. Pronađe autorizovane uređaje sa aktivnim push pretplatama.
8. Atomski rezerviše termin slanja.
9. Pošalje notifikacije.
10. Evidentira rezultat.
11. Izračuna sledeći termin slanja.

Dodatni tehnički zahtevi:

- Vremenska zona Europe/Belgrade.
- Automatsko prilagođavanje letnjem i zimskom računanju vremena.
- Idempotentno izvršavanje schedulera.
- Zaštita od paralelne obrade.
- Sprečavanje duplog slanja notifikacija.
- Retry mehanizam za privremene greške.
- Ograničen broj ponovnih pokušaja.
- Automatsko uklanjanje nevažećih push pretplata.
- Ograničeno vreme važenja notifikacije (TTL).
- Sprečavanje slanja zastarelih podsetnika.
- Evidencija uspešnih, neuspešnih i preskočenih slanja.
- Nezavisnost od lokalnog računara i korisničkog browsera.

### 12.9. Struktura podataka za notifikacije

| Tabela | Namena |
|---|---|
| notification_schedules | Konfiguracija zakazanih notifikacija |
| notification_subscriptions | Web Push pretplate povezanih uređaja |
| notification_logs | Istorija izvršavanja i slanja |
| notification_preferences | Podešavanja notifikacija po uređaju |
| notification_templates | Šabloni personalizovanih poruka |
| notification_outbox | Pouzdana obrada događaja za slanje |

Sve relevantne tabele povezati sa household i device entitetima.

Implementirati odgovarajuće indekse, jedinstvena ograničenja i RLS politike.

### 12.10. Bezbednost notifikacija

- Samo administrator može kreirati, menjati i brisati zakazane notifikacije.
- Samo administrator može slati testne i ručne notifikacije.
- Samo autorizovani uređaji mogu registrovati push pretplatu.
- Korisnički uređaj može upravljati isključivo sopstvenim podešavanjima notifikacija.
- Privatni VAPID ključ čuvati isključivo na serverskoj strani.
- Supabase Service Role ključ ne sme biti dostupan na frontendu.
- Zaštititi Edge Functions od neautorizovanog izvršavanja.
- Primeniti rate limiting.
- Opozvati push pretplatu prilikom uklanjanja povezanog uređaja.
- Proveravati autorizaciju uređaja neposredno pre svakog slanja.
- Ne prikazivati osetljive podatke ili informacije o porodičnom rasporedu na zaključanom ekranu.

### 12.11. Administratorski interfejs

Sekcija Notifications treba da sadrži sledeće podsekcije:

**Overview**

- Broj aktivnih schedulera.
- Broj uređaja sa aktivnim notifikacijama.
- Broj poslatih notifikacija.
- Broj preskočenih notifikacija.
- Broj neuspešnih slanja.
- Sledeća zakazana notifikacija.

**Scheduler**

- Kreiranje i uređivanje zakazanih notifikacija.
- Podešavanje vremena i učestalosti.
- Definisanje uslova za slanje.
- Izbor ciljanih uređaja.
- Aktiviranje i deaktiviranje.

**Templates**

- Upravljanje šablonima poruka.
- Dinamički parametri.
- Live Preview.

**Devices**

- Pregled uređaja sa aktivnim push pretplatama.
- Status dozvole za notifikacije.
- Vreme poslednjeg uspešnog slanja.
- Slanje testne notifikacije.
- Deaktiviranje notifikacija za pojedinačni uređaj.

**History**

- Istorija slanja.
- Statusi izvršavanja.
- Razlozi preskakanja.
- Greške i ponovni pokušaji.
- Filtriranje rezultata.

### 12.12. PWA kompatibilnost

Obezbediti podršku za:

- Android telefone i tablete sa kompatibilnim browserom.
- iPhone i iPad uređaje sa iOS/iPadOS 16.4 ili novijim, uz instaliranu PWA na početnom ekranu.
- Desktop browsere koji podržavaju Web Push.

Notifikacije treba da funkcionišu kada je:

- Aplikacija otvorena.
- Aplikacija minimizovana.
- Aplikacija zatvorena.
- Uređaj zaključan.
- Računar na kojem je aplikacija razvijena ugašen.

Prijem notifikacija zavisi od internet konekcije, dozvola korisnika, podrške browsera i podešavanja operativnog sistema.

Ukoliko uređaj nema internet konekciju, push servis može odložiti isporuku do isteka definisanog TTL-a.

### 12.13. Testiranje

Implementirati automatizovane testove za sledeće scenarije:

- Slanje notifikacije u zakazano vreme.
- Slanje kada postoje nezavršene obaveze.
- Preskakanje kada su sve obaveze završene.
- Preskakanje dana sa statusom „Kod Oca“.
- Preskakanje dana bez planiranih obaveza.
- Slanje na više povezanih uređaja.
- Slanje samo na odabrane uređaje.
- Dinamičko generisanje sadržaja poruke.
- Sprečavanje duplog slanja.
- Promenu vremenske zone i letnjeg računanja vremena.
- Opoziv pristupa uređaju.
- Nevažeću push pretplatu.
- Odbijenu dozvolu za notifikacije.
- Privremene greške i retry mehanizam.
- Neautorizovane pokušaje upravljanja schedulerom.

Prijem notifikacija kada aplikacija nije otvorena dodatno validirati na fizičkim Android i iOS uređajima.

### 12.14. Kriterijumi prihvatanja

Funkcionalnost se smatra završenom kada:

- Administrator može samostalno upravljati zakazanim notifikacijama.
- Sistem šalje Danilu podsetnik svakog dana u 21:00 ukoliko ima nezavršene obaveze.
- Danilo ne dobija podsetnik ukoliko je završio sve obaveze.
- Danilo ne dobija podsetnik tokom dana označenih kao „Kod Oca“.
- Notifikacije se šalju autorizovanim uređajima sa aktivnim push pretplatama.
- Klikom na notifikaciju otvara se odgovarajući dnevni pregled.
- Administrator ima pregled istorije slanja i razloga preskakanja.
- Sistem ima zaštitu od dupliranja notifikacija.
- Sistem funkcioniše preko Supabase infrastrukture bez lokalnog servera, VPN-a ili Tailscale-a.

## 13. Daily Completion Celebration

Implementirati automatsku čestitku u vidu push notifikacije kada Danilo završi sve obaveze predviđene za trenutni dan.

### 13.1. Konfiguracija notifikacije

- **Naziv:** Daily Completion Celebration.
- **Naslov:** Bravo, Danilo! 🎉
- **Poruka:** Završio si sve današnje obaveze. Ponosni smo na tebe! ❤️
- **Okidač:** Završeno 100% dnevnih obaveza.
- **Vreme slanja:** Odmah nakon završavanja poslednje obaveze i uspešne serverske sinhronizacije.
- **Tip:** Event-driven notification.
- **Podrazumevani status:** Aktivna.
- **Ciljani uređaji:** Svi autorizovani uređaji sa aktivnim push pretplatama.
- **Vremenska zona:** Europe/Belgrade.

### 13.2. Pravila izvršavanja

- Notifikacija se šalje samo jednom dnevno po ciljanom uređaju.
- Ponovno označavanje već završene obaveze ne sme izazvati ponovno slanje notifikacije.
- Notifikacija se ne šalje danima sa statusom „Kod Oca“.
- Notifikacija se ne šalje ukoliko za trenutni dan nema planiranih obaveza.
- Stanje obaveza proverava se direktno iz Supabase baze.
- Sprečiti dupliranje notifikacija prilikom istovremenog izvršavanja obaveza sa više uređaja.
- Ukoliko sve obaveze ostanu završene, automatski preskočiti večernji podsetnik u 21:00.
- Evidentirati slanje notifikacije u Notification History.
- Ne slati zastarele čestitke za prethodne dane nakon naknadne offline sinhronizacije.

### 13.3. Administratorska podešavanja

U okviru postojećeg Notification Schedulera administrator može:

- Aktivirati i deaktivirati notifikaciju.
- Izmeniti naslov i sadržaj poruke.
- Izabrati ciljane uređaje.
- Koristiti dinamičke parametre.
- Pregledati izgled notifikacije.
- Poslati testnu notifikaciju.
- Pregledati istoriju slanja.

### 13.4. Proslava unutar aplikacije

Kada Danilo završi sve dnevne obaveze, aplikacija treba da prikaže:

- Animaciju konfeta.
- Srećnu DADO maskotu.
- Zlatnu zvezdicu za uspešno završen dan.
- Progress bar sa 100% izvršenih obaveza.
- Motivacionu poruku:

**Bravo, Danilo! Ponosni smo na tebe! ❤️**

Proslava treba da bude pozitivna, zabavna i prilagođena deci.

### 13.5. Tehnička implementacija

- Event-driven izvršavanje bez čekanja na redovni Notification Scheduler.
- Supabase Database Trigger.
- Supabase Edge Function.
- Transactional Outbox za pouzdanu obradu događaja.
- Korišćenje postojeće Web Push i VAPID infrastrukture.
- Serverska validacija svih uslova.
- Idempotency mehanizam na osnovu household ID-a, korisnika, datuma, tipa notifikacije i ciljanog uređaja.
- Podrška za real-time i offline sinhronizaciju.
- Retry mehanizam za privremene greške.
- Periodični recovery proces za neobrađene događaje.
- Vremenska zona Europe/Belgrade.
- Notifikacija mora funkcionisati nezavisno od toga da li je aplikacija otvorena.

### 13.6. Kriterijumi prihvatanja

- Danilo automatski dobija čestitku nakon završavanja poslednje dnevne obaveze, ukoliko su uređaj i push servis dostupni.
- Svaki ciljani uređaj dobija najviše jednu planiranu čestitku dnevno.
- Administrator može upravljati notifikacijom.
- Aplikacija vizuelno proslavlja uspešno završen dan.
- Notifikacija se ne šalje tokom dana označenih kao „Kod Oca“.
- Funkcionalnost ne zahteva lokalni server ili uključen računar.

## 14. Globalna pravila i poslovna logika

- Nedelja počinje ponedeljkom i završava se nedeljom.
- Podrazumevana vremenska zona aplikacije je Europe/Belgrade.
- Buduće obaveze nije moguće označiti kao završene.
- Dani sa statusom „Kod Oca“ ne računaju se u statistiku.
- Dani bez planiranih obaveza ne računaju se kao neuspešni.
- Dani sa statusom „Kod Oca“ ne prekidaju streak.
- Dan je uspešno završen kada su sve planirane obaveze završene.
- Dan bez planiranih obaveza ne smatra se automatski uspešno završenim.
- Statistika se računa na osnovu istorijski važećeg rasporeda obaveza.
- Sve promene se automatski čuvaju.
- Supabase predstavlja centralni izvor podataka.
- Offline podaci moraju biti validirani prilikom sinhronizacije.
- Poslovna i bezbednosna pravila ne smeju zavisiti isključivo od frontend implementacije.

### 14.1. Pravila notifikacija

| Stanje dana | Podsetnik u 21:00 | Čestitka |
|---|---|---|
| Sve obaveze završene pre 21:00 | Ne | Da |
| Postoje nezavršene obaveze | Da | Ne |
| Sve obaveze završene nakon 21:00 | Već poslat ako je bio potreban | Da |
| Kod Oca | Ne | Ne |
| Nema planiranih obaveza | Ne | Ne |
| Sve obaveze ponovo označene kao završene | Zavisi od stanja u 21:00 | Bez ponovnog slanja |

## 15. Globalni kriterijumi prihvatanja

Aplikacija se smatra spremnom za produkciju kada:

- Može da se instalira kao PWA na telefonu i tabletu.
- Korisnik ne mora da se prijavljuje email adresom i lozinkom.
- Uređaji se bezbedno povezuju jednokratnim kodom.
- Neautorizovani uređaji nemaju pristup podacima.
- Administrator može opozvati pristup povezanom uređaju.
- Podaci se automatski sinhronizuju između uređaja.
- Offline promene se bezbedno sinhronizuju nakon povezivanja.
- Administrator može upravljati obavezama.
- Administrator može pregledati statistiku i grafikone.
- Administrator može dodeljivati status „Kod Oca“.
- Dani sa statusom „Kod Oca“ pravilno se izuzimaju iz statistike i notifikacija.
- Administrator može upravljati Notification Schedulerom.
- Večernji podsetnik šalje se samo kada je potreban.
- Automatska čestitka šalje se nakon završavanja svih dnevnih obaveza.
- Gamifikacija i DADO maskota funkcionišu.
- Aplikacija je prilagođena telefonima i tabletima.
- RLS politike i serverska autorizacija su testirane.
- Produkcioni kredencijali su bezbedno konfigurisani.
- Backup i restore proces je dokumentovan i validiran.
- Aplikacija funkcioniše bez lokalnog servera, VPN-a ili Tailscale-a.

## 16. Ograničenja i pravila implementacije

Development može da se nastavi bez pristupa produkcionom Supabase projektu.

Dozvoljeno je:

- Lokalno implementiranje aplikacije.
- Kreiranje migracija.
- Implementiranje RLS politika.
- Implementiranje autentifikacije.
- Implementiranje Device Pairing sistema.
- Implementiranje Edge Functions.
- Implementiranje Realtime sinhronizacije.
- Implementiranje notifikacija.
- Implementiranje PWA funkcionalnosti.
- Lokalno testiranje.
- Priprema deployment konfiguracije.

Nije dozvoljeno bez odobrenja vlasnika projekta:

- Kreiranje cloud resursa.
- Produkcioni deployment.
- Primena migracija na produkcionu bazu.
- Kreiranje produkcionih administratorskih naloga.
- Uvođenje plaćenih servisa.
- Isključivanje bezbednosnih politika radi jednostavnije implementacije.
- Hardkodovanje kredencijala.
- Slanje razvojnih test podataka u produkciju.

### 16.1. Produkcione vrednosti koje će biti naknadno dostavljene

- Supabase Project Reference.
- Supabase Project URL.
- Supabase Publishable Key.
- Supabase server-side credentials.
- Email adresa inicijalnog administratora.
- Vercel Production URL.
- VAPID credentials.
- Konačni Supabase subscription plan.

Nedostatak ovih vrednosti ne sme blokirati lokalnu implementaciju i validaciju.

Ne izmišljati produkcione vrednosti i ne tretirati placeholder konfiguraciju kao produkciono spremnu.

---

**DADO — Plan it. Do it.**

Planiraj. Završi. Budi ponosan na sebe. ⭐



# Supabase Decisions — DADO

## 1. Supabase project ownership and environment access

- **Owner:** Dušan Milenković.
- **Project:** Create a new Supabase project dedicated to DADO.
- **Organization:** Personal Supabase organization.
- **Development environment:** Local Supabase instance using Supabase CLI and Docker.
- **Production environment:** Dedicated cloud-hosted Supabase project named `dado-production`.
- **Region:** European region, preferably Frankfurt if available.
- **Access management:** The project owner manages access and grants permissions when necessary.
- **Credentials:** All credentials must be provided through environment variables and must never be committed to the repository.

Development should continue locally without requiring access to the production Supabase project.

All database migrations, RLS policies, database functions, seed data and Edge Functions must be version-controlled.

Production migrations and deployments require explicit approval from the project owner.

## 2. Initial household and administrator provisioning

DADO is initially intended for a single household and a single child, Danilo.

The architecture should support multiple households in the future, but multi-household management is not required in the initial release.

- **Initial household name:** DADO.
- **Initial child profile:** Danilo.
- **Initial administrator:** Dušan Milenković.
- **Provisioning method:** One-time, operator-controlled bootstrap procedure.
- **Administrator registration:** Disabled for the public.
- **Device registration:** Anonymous authentication followed by secure device pairing.

The initial administrator should be created manually through the Supabase Dashboard or an authorized server-side provisioning script.

Provide an idempotent bootstrap script that:

1. Creates the initial household.
2. Associates an existing, explicitly authorized administrator account with the household.
3. Creates the initial child profile.
4. Creates default application settings.
5. Creates the default Smart Notification Scheduler.
6. Verifies that the administrator has the required permissions.

The bootstrap script must not contain hardcoded credentials or automatically promote arbitrary users.

Initial administrator credentials will be configured separately by the project owner.

## 3. Authentication settings

### Anonymous authentication

Supabase Anonymous Auth is approved and required.

- Anonymous sessions are automatically created when a new device opens the application.
- Anonymous authentication alone must not grant access to household data.
- Access is granted only after successful device pairing.
- Each paired device must have its own identity.
- Sessions should persist across application restarts.
- Session refresh should be handled automatically.
- Revoked devices must lose access to household data.
- If a device loses its local session, it must complete the pairing process again.

### Device pairing

- Pairing codes are generated by an administrator.
- Use a randomly generated six-digit numeric code.
- Codes expire after five minutes.
- Codes are single-use.
- Allow a maximum of five failed attempts per pairing challenge.
- Apply additional server-side rate limiting across sessions and IP addresses.
- Store pairing codes securely using a keyed hash or equivalent server-side protection.
- Validate and consume pairing codes atomically on the server.
- Administrators can revoke access for individual devices.

### Administrator authentication

- Email/password authentication is approved.
- Public administrator registration must remain disabled.
- Administrator accounts are created manually by the project owner.
- Administrator email addresses must be verified.
- Minimum password length: 12 characters.
- Strong password requirements must be enforced.
- Password reset must be supported.
- TOTP-based MFA must be supported and required for production administrators.
- Administrative database operations must verify the administrator role and required authentication assurance level.
- Administrator sessions should persist securely and support explicit logout.
- Administrator roles must not be assignable through client-controlled metadata.

### Auth configuration

- Enable Anonymous Auth.
- Enable email/password authentication.
- Disable unused authentication providers.
- Prevent public creation of email/password administrator accounts while preserving anonymous device authentication.
- Enable CAPTCHA or equivalent abuse protection where appropriate.
- Configure allowed redirect URLs explicitly.
- Do not use wildcard production redirect URLs.
- Use separate authentication configuration for local development and production.
- Enforce RLS policies for all application data.

The application must distinguish between anonymous users, authorized paired devices and administrators.

## 4. Production configuration and deployment

### Frontend hosting

- **Provider:** Vercel.
- **Application type:** React/Vite PWA.
- **Deployment source:** Private GitHub repository.
- **Initial domain:** Vercel-provided HTTPS domain.
- **Custom domain:** Optional and may be configured later.
- **Production deployment:** Controlled by the project owner.
- **Tailscale/VPN:** Not required.

The application must be accessible from authorized phones and tablets over the internet without requiring a local computer or server to remain running.

### Supabase production

- **Project:** `dado-production`.
- **Database:** Supabase PostgreSQL.
- **Authentication:** Supabase Auth.
- **Synchronization:** Supabase Realtime.
- **Server-side logic:** Supabase Edge Functions and database functions.
- **Scheduled jobs:** Supabase Cron.
- **Notifications:** Web Push with VAPID authentication.
- **Application timezone:** Europe/Belgrade.
- **Initial subscription:** Supabase Free plan, subject to operational requirements and platform limits.

### Environment variables

Frontend environment variables:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_VAPID_PUBLIC_KEY`
- `VITE_APP_NAME`
- `VITE_APP_URL`

Server-side secrets:

- Supabase server-side secret/service-role credentials.
- `VAPID_PRIVATE_KEY`
- `VAPID_PUBLIC_KEY`
- `VAPID_SUBJECT`
- `PAIRING_CODE_SECRET`
- Scheduler invocation secrets, if required.

Provide an `.env.example` file containing variable names and safe placeholders only.

Production secrets must be configured through Vercel and Supabase secret management systems as appropriate.

Never expose privileged credentials to the frontend.

### Database migrations

- Store migrations in `supabase/migrations/`.
- All schema changes must be reproducible.
- Avoid undocumented manual production schema changes.
- Validate migrations locally before production deployment.
- Production migrations require project owner approval.
- Seed data must be separated from production migrations.
- Never deploy development test data to production.

### Backups

- Implement a documented database backup and restoration procedure.
- Perform encrypted database backups at least weekly.
- Store backups outside the production Supabase project.
- Create a backup before destructive migrations.
- Periodically verify that backups can be restored.
- Use managed Supabase backups if supported by the selected subscription plan.

### Logging and monitoring

Monitor:

- Authentication failures.
- Device pairing attempts.
- Device revocations.
- Administrator activities.
- Edge Function errors.
- Scheduler executions.
- Push notification failures.
- Database and Realtime errors.

Logs must not contain passwords, access tokens, private keys, pairing codes or unnecessary personal information.

### Smart Notification Scheduler

Provision the following default notification:

- **Name:** Evening Reminder.
- **Title:** DADO — Vreme za proveru! 📋
- **Message:** Da li si završio i popunio svoje obaveze?
- **Time:** 21:00.
- **Repeat:** Every day.
- **Timezone:** Europe/Belgrade.
- **Enabled:** Yes.
- **Condition:** At least one scheduled daily task remains incomplete.
- **Target:** All authorized devices with active push subscriptions.
- **Skip days marked as "Kod Oca":** Yes.
- **Skip days without scheduled tasks:** Yes.
- **Skip when all tasks are completed:** Yes.

All additional notification schedules should be disabled by default.

Supabase Cron and Edge Functions must execute notifications independently of the frontend application.

## 5. Implementation authorization

The development team is authorized to proceed with:

- Local Supabase configuration.
- Database schema implementation.
- Database migrations.
- RLS policies.
- Authentication implementation.
- Device pairing.
- Bootstrap scripts.
- Edge Functions.
- Realtime synchronization.
- Notification Scheduler.
- PWA implementation.
- Local integration and security testing.
- Deployment configuration and documentation.

The development team must not:

- Create unauthorized cloud resources.
- Deploy to production without approval.
- Apply migrations to an unidentified Supabase project.
- Create live administrator accounts without authorization.
- Hardcode credentials.
- Disable security policies to simplify implementation.
- Introduce paid services without approval.

Missing production credentials must not block local development.

## 6. Pending production configuration

The following values will be provided by the project owner before production deployment:

- Supabase project reference.
- Supabase project URL.
- Supabase publishable key.
- Required server-side credentials.
- Initial administrator email address.
- Vercel production URL.
- VAPID credentials.
- Final production subscription plan.

Do not invent these values or treat placeholder configuration as production-ready.

Continue implementation and local validation without waiting for production credentials.
