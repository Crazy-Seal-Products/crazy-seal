---- MODULE ContractorRecords ----
\* Contractor records: the dealer-list import, the admin's edits, the contractor's own edits in the
\* portal's brand studio, the automatic companies Pro accounts get, and the hidden rows the Shopify
\* sync adds, and what they do to the public pages at /contractor/<page address>.
\* The Shopify customer links on these rows are modeled separately, in ContractorLinks.tla.
\*
\* Code this model describes (uncommitted working tree on chore/nextjs-security-patch, 2026-12-05):
\*   scripts/import-contractors.mjs              matches each sheet row on import_key (segment, email
\*                                               or name, home state) and writes its listed fields
\*                                               except those in edited_fields; else links a
\*                                               same-email contractor no sheet row owns (any one,
\*                                               automatic companies included); else holds a row whose
\*                                               company (or name and state) is listed; else inserts a
\*                                               row with an address no one has or had
\*   src/lib/portal/admin/contractor-actions.ts  createContractor (no import_key; marks the fields the
\*                                               admin filled as edited) and saveContractor (reads the
\*                                               row, then writes every field from the form and
\*                                               edited_fields = what it read plus what changed; a new
\*                                               address keeps the old one in contractor_redirects)
\*   src/lib/contractor/brand-actions.ts         saveBrand, the brand studio ("Your page"): reads the
\*                                               row, then writes the phone and the brand fields and
\*                                               edited_fields = what it read plus 'phone' if changed
\*   src/lib/contractor/provision.ts, viewer.ts  an account matching no contractor gets an automatic,
\*                                               hidden company (import_key 'auto:<id>'); its owner
\*                                               moves to a real contractor with its email once one
\*                                               appears, leaving the automatic row behind
\*   src/lib/contractors/shopify-sync.ts         adds a hidden row for a Shopify dealer no contractor
\*                                               matches (automatic companies are never matched)
\*   src/lib/contractors/data.ts                 getPublicContractor, and currentAddressFor, which the
\*                                               page uses to redirect an old address
\*
\* Fixed = TRUE is the code since the 2026-11-10 fix (today.cfg). Fixed = FALSE is the code before
\* it (before.cfg):
\*   1. the import leaves a field alone once an admin has changed it;
\*   2. when no row has the sheet row's key, the import links the key to a contractor with the same
\*      email; when one has the same company it holds the row for an admin to review; only
\*      otherwise does it add a page;
\*   3. renaming a page address keeps the old address as a redirect to the same contractor, and an
\*      address that redirects is never given to anyone else.
\* Portal = TRUE (today.cfg) adds what came with the contractor portal (a1f3833): the brand studio,
\* D's Pro account (with D's first email) and its automatic company, the sync's hidden row for D, a
\* second field (the city, which only admins edit) and a third row; and it splits an admin save into
\* its read and its write, which only matters now that a second writer (the brand studio) exists.
\* Portal = FALSE (before.cfg) is the model as it was.
\* Guarded = TRUE (today.cfg) is the fixes of 2026-12-05 (040_contractor_records_guards.sql and the
\* import): edited_fields only grows (a trigger joins each save's list with the row's list as it is
\* then), the import never links a sheet row to an automatic company or holds one for review because
\* of it, and moving to a real contractor deletes the empty automatic company (release_auto_company).
\* before-guards.cfg is the portal code before those fixes.
\*
\* Abstractions: dealer D is on the sheet. Dealer E, another contact at the same company (so the
\* code makes the same address from the name), is only ever added by hand. The phone stands for the
\* list fields both an admin and the contractor can change, the city for those only an admin can.
\* "a", "a2", "a3" are the addresses the code makes from the company name, in the order it tries
\* them; "b" is one an admin types. The import runs at most MaxImports times, each run in one step.
\* One admin save and one brand save can be in progress at a time; an admin's form holds the row as
\* the save read it.
EXTENDS Naturals, FiniteSets

CONSTANTS Fixed, Portal, MaxImports, Guarded

Rows == IF Portal THEN 1..3 ELSE 1..2
Dealers == {"D", "E"}
Made == <<"a", "a2", "a3">>
Addresses == {"a", "a2", "a3", "b"}
Fields == {"phone", "city"}
\* The email on D's Pro account (and D's Shopify customer): D's first sheet email.
AccountEmail == "old"

VARIABLES
    used,        \* used[i]: row i exists
    dealer,      \* dealer[i]: whose row it is, "D" or "E"
    key,         \* key[i]: its import_key: "none", "auto" (an automatic company), "shopify" (the
                 \*   sync's row, no key) or the sheet email it was matched on
    email,       \* email[i]: "old", "new" (D's two emails) or "e"
    address,     \* address[i]: its page address
    listed,      \* listed[i]: is_listed (automatic companies and the sync's rows are hidden)
    phone,       \* phone[i]: "sheet", "admin" (as an admin typed it) or "owner" (from the brand studio)
    city,        \* city[i]: "sheet" or "admin"
    edited,      \* edited[i]: its edited_fields, a subset of Fields
    sheet,       \* the email on D's sheet row: "old", then maybe "new"
    imports,     \* how many times the import has run
    redirect,    \* redirect[s]: the row an old address leads to (Fixed only), 0 for none
    shared,      \* the address someone shared, "none" before that
    sharedFor,   \* whose page that address was when it was shared
    owns,        \* the row whose portal D's account owns, 0 before it opens the portal
    synced,      \* the Shopify sync has added its hidden row for D
    adminRow,    \* the row an admin save has read and not yet written, 0 for none
    adminWhat,   \* what that save changes: "phone", "city" or "address"
    adminEdited, \* edited_fields as that save read them
    adminPhone,  \* the phone as that save read it (and its form holds)
    adminCity,   \* the city as that save read it
    brandRow,    \* the row a brand studio save has read and not yet written, 0 for none
    brandEdited, \* edited_fields as that save read them
    undoneAdmin, \* an import has written over a field an admin set
    undoneOwner  \* an import has written over a field the contractor set in the brand studio

vars == <<used, dealer, key, email, address, listed, phone, city, edited, sheet, imports, redirect, shared,
          sharedFor, owns, synced, adminRow, adminWhat, adminEdited, adminPhone, adminCity, brandRow,
          brandEdited, undoneAdmin, undoneOwner>>
saves == <<adminRow, adminWhat, adminEdited, adminPhone, adminCity, brandRow, brandEdited>>

Init ==
    /\ used = [i \in Rows |-> FALSE]
    /\ dealer = [i \in Rows |-> "D"]
    /\ key = [i \in Rows |-> "none"]
    /\ email = [i \in Rows |-> "old"]
    /\ address = [i \in Rows |-> "a"]
    /\ listed = [i \in Rows |-> TRUE]
    /\ phone = [i \in Rows |-> "sheet"]
    /\ city = [i \in Rows |-> "sheet"]
    /\ edited = [i \in Rows |-> {}]
    /\ sheet = "old"
    /\ imports = 0
    /\ redirect = [s \in Addresses |-> 0]
    /\ shared = "none"
    /\ sharedFor = "D"
    /\ owns = 0
    /\ synced = FALSE
    /\ adminRow = 0
    /\ adminWhat = "phone"
    /\ adminEdited = {}
    /\ adminPhone = "sheet"
    /\ adminCity = "sheet"
    /\ brandRow = 0
    /\ brandEdited = {}
    /\ undoneAdmin = FALSE
    /\ undoneOwner = FALSE

Live == {i \in Rows : used[i]}

\* Addresses no new page may take: those in use, and (Fixed) those that redirect.
Taken == {address[i] : i \in Live} \cup (IF Fixed THEN {s \in Addresses : redirect[s] # 0} ELSE {})

CanMake == \E n \in 1..3 : Made[n] \notin Taken
\* uniqueSlug in the import, createContractor, the sync and provision.ts (freeSlug): the first
\* address made from the name that is free.
MadeAddress == Made[CHOOSE n \in 1..3 : Made[n] \notin Taken /\ \A m \in 1..3 : m < n => Made[m] \in Taken]

CanInsert == (\E i \in Rows : ~used[i]) /\ CanMake
NewRow == CHOOSE i \in Rows : ~used[i] /\ \A j \in Rows : j < i => used[j]

\* A new row. One an admin adds by hand has the phone the admin typed, marked edited.
Insert(d, k, e, isListed) ==
    LET i == NewRow IN
    /\ used' = [used EXCEPT ![i] = TRUE]
    /\ dealer' = [dealer EXCEPT ![i] = d]
    /\ key' = [key EXCEPT ![i] = k]
    /\ email' = [email EXCEPT ![i] = e]
    /\ address' = [address EXCEPT ![i] = MadeAddress]
    /\ listed' = [listed EXCEPT ![i] = isListed]
    /\ phone' = [phone EXCEPT ![i] = IF k = "none" THEN "admin" ELSE "sheet"]
    /\ city' = [city EXCEPT ![i] = "sheet"]
    /\ edited' = [edited EXCEPT ![i] = IF k = "none" THEN {"phone"} ELSE {}]

\* The import writes the sheet's listed fields into row i. Fixed: not a field in edited_fields.
Rewrite(i) ==
    LET keeps(f) == Fixed /\ f \in edited[i]
        phoneTo == IF keeps("phone") THEN phone[i] ELSE "sheet"
        cityTo == IF keeps("city") THEN city[i] ELSE "sheet"
    IN
    /\ phone' = [phone EXCEPT ![i] = phoneTo]
    /\ city' = [city EXCEPT ![i] = cityTo]
    /\ email' = [email EXCEPT ![i] = sheet]
    /\ undoneAdmin' = (undoneAdmin \/ (phone[i] = "admin" /\ phoneTo # "admin") \/ (city[i] = "admin" /\ cityTo # "admin"))
    /\ undoneOwner' = (undoneOwner \/ (phone[i] = "owner" /\ phoneTo # "owner"))

\* scripts/import-contractors.mjs, for D's sheet row, in one step.
Import ==
    /\ imports < MaxImports
    /\ imports' = imports + 1
    /\ LET match == {i \in Live : key[i] = sheet}
           \* Guarded: an automatic company is never the dealer's row, by email or by company.
           sameEmail == {i \in Live : email[i] = sheet /\ (Guarded => key[i] # "auto")}
           sameCompany == {i \in Live : Guarded => key[i] # "auto"}
       IN IF match # {}
          THEN /\ Rewrite(CHOOSE i \in match : TRUE)
               /\ UNCHANGED <<used, dealer, key, address, listed, edited>>
          ELSE IF Fixed /\ sameEmail # {}
          THEN \E i \in sameEmail :
               /\ key' = [key EXCEPT ![i] = sheet]
               /\ Rewrite(i)
               /\ UNCHANGED <<used, dealer, address, listed, edited>>
          ELSE IF Fixed /\ sameCompany # {}
          THEN UNCHANGED <<used, dealer, key, email, address, listed, phone, city, edited, undoneAdmin, undoneOwner>>
          ELSE /\ CanInsert
               /\ Insert("D", sheet, sheet, TRUE)
               /\ UNCHANGED <<undoneAdmin, undoneOwner>>
    /\ UNCHANGED <<sheet, redirect, shared, sharedFor, owns, synced>>
    /\ UNCHANGED saves

\* The dealer's email changes on the sheet before the next import.
EmailChanges ==
    /\ sheet = "old"
    /\ sheet' = "new"
    /\ UNCHANGED <<used, dealer, key, email, address, listed, phone, city, edited, imports, redirect, shared, sharedFor, owns, synced, undoneAdmin, undoneOwner>>
    /\ UNCHANGED saves

\* Portal = FALSE: saveContractor in one step, as first modeled.
AdminEditsPhone(i) ==
    /\ ~Portal
    /\ used[i]
    /\ "phone" \notin edited[i]
    /\ phone' = [phone EXCEPT ![i] = "admin"]
    /\ edited' = [edited EXCEPT ![i] = @ \cup {"phone"}]
    /\ UNCHANGED <<used, dealer, key, email, address, listed, city, sheet, imports, redirect, shared, sharedFor, owns, synced, undoneAdmin, undoneOwner>>
    /\ UNCHANGED saves

AdminRenames(i) ==
    /\ ~Portal
    /\ used[i]
    /\ "b" \notin Taken
    /\ address' = [address EXCEPT ![i] = "b"]
    /\ redirect' = IF Fixed THEN [redirect EXCEPT ![address[i]] = i] ELSE redirect
    /\ UNCHANGED <<used, dealer, key, email, listed, phone, city, edited, sheet, imports, shared, sharedFor, owns, synced, undoneAdmin, undoneOwner>>
    /\ UNCHANGED saves

\* Portal = TRUE: saveContractor reads the row (and checks a new address is free) ...
AdminStartsSave(i, what) ==
    /\ Portal
    /\ adminRow = 0
    /\ used[i]
    /\ what = "phone" => phone[i] # "admin"
    /\ what = "city" => city[i] # "admin"
    /\ what = "address" => "b" \notin Taken
    /\ adminRow' = i
    /\ adminWhat' = what
    /\ adminEdited' = edited[i]
    /\ adminPhone' = phone[i]
    /\ adminCity' = city[i]
    /\ UNCHANGED <<used, dealer, key, email, address, listed, phone, city, edited, sheet, imports, redirect, shared, sharedFor, owns, synced, brandRow, brandEdited, undoneAdmin, undoneOwner>>

\* ... then writes every field from the form and edited_fields = what it read plus what it changed.
AdminFinishesSave ==
    LET i == adminRow IN
    /\ adminRow # 0
    /\ phone' = [phone EXCEPT ![i] = IF adminWhat = "phone" THEN "admin" ELSE adminPhone]
    /\ city' = [city EXCEPT ![i] = IF adminWhat = "city" THEN "admin" ELSE adminCity]
    \* Guarded: the trigger joins the save's list with the row's list as it is now.
    /\ edited' = [edited EXCEPT ![i] = adminEdited \cup (IF adminWhat \in Fields THEN {adminWhat} ELSE {}) \cup (IF Guarded THEN edited[i] ELSE {})]
    /\ address' = IF adminWhat = "address" THEN [address EXCEPT ![i] = "b"] ELSE address
    /\ redirect' = IF adminWhat = "address" /\ Fixed THEN [redirect EXCEPT ![address[i]] = i] ELSE redirect
    /\ adminRow' = 0
    /\ adminWhat' = "phone"
    /\ adminEdited' = {}
    /\ adminPhone' = "sheet"
    /\ adminCity' = "sheet"
    /\ UNCHANGED <<used, dealer, key, email, listed, sheet, imports, shared, sharedFor, owns, synced, brandRow, brandEdited, undoneAdmin, undoneOwner>>

\* saveBrand, from the portal of the row D's account owns: reads the row ...
BrandStartsSave ==
    /\ Portal
    /\ owns # 0
    /\ brandRow = 0
    /\ phone[owns] # "owner"
    /\ brandRow' = owns
    /\ brandEdited' = edited[owns]
    /\ UNCHANGED <<used, dealer, key, email, address, listed, phone, city, edited, sheet, imports, redirect, shared, sharedFor, owns, synced, adminRow, adminWhat, adminEdited, adminPhone, adminCity, undoneAdmin, undoneOwner>>

\* ... then writes the phone (and the brand fields) and edited_fields = what it read plus 'phone'.
BrandFinishesSave ==
    /\ brandRow # 0
    /\ phone' = [phone EXCEPT ![brandRow] = "owner"]
    /\ edited' = [edited EXCEPT ![brandRow] = brandEdited \cup {"phone"} \cup (IF Guarded THEN edited[brandRow] ELSE {})]
    /\ brandRow' = 0
    /\ brandEdited' = {}
    /\ UNCHANGED <<used, dealer, key, email, address, listed, city, sheet, imports, redirect, shared, sharedFor, owns, synced, adminRow, adminWhat, adminEdited, adminPhone, adminCity, undoneAdmin, undoneOwner>>

\* Contractors with D's account email that aren't automatic companies (contractorsWithEmail, link.ts).
RealWithAccountEmail == {i \in Live : email[i] = AccountEmail /\ key[i] # "auto"}

\* D's Pro account opens the portal for the first time (getViewerState): exactly one contractor with
\* its email (and no owner, as no one else signs in here) makes it the owner; none, or several,
\* gives it an automatic company: a hidden row with its email (provisionCompany).
ProAccountOpensPortal ==
    /\ Portal
    /\ owns = 0
    /\ IF Cardinality(RealWithAccountEmail) = 1
       THEN /\ owns' = CHOOSE i \in RealWithAccountEmail : TRUE
            /\ UNCHANGED <<used, dealer, key, email, address, listed, phone, city, edited>>
       ELSE /\ CanInsert
            /\ owns' = NewRow
            /\ Insert("D", "auto", AccountEmail, FALSE)
    /\ UNCHANGED <<sheet, imports, redirect, shared, sharedFor, synced, undoneAdmin, undoneOwner>>
    /\ UNCHANGED saves

\* The owner of only an automatic company loads the portal after a real contractor with its email
\* appeared: it moves there (viewer.ts, releaseAutoCompany then linkAsOwner). Before Guarded the
\* automatic row stays, empty; Guarded, release_auto_company deletes it (nothing was made there).
MovesToRealCompany ==
    /\ Portal
    /\ owns # 0
    /\ key[owns] = "auto"
    /\ Cardinality(RealWithAccountEmail) = 1
    /\ owns' = CHOOSE i \in RealWithAccountEmail : TRUE
    /\ used' = IF Guarded THEN [used EXCEPT ![owns] = FALSE] ELSE used
    /\ UNCHANGED <<dealer, key, email, address, listed, phone, city, edited, sheet, imports, redirect, shared, sharedFor, synced, undoneAdmin, undoneOwner>>
    /\ UNCHANGED saves

\* The Shopify sync adds a hidden row for D, a Shopify dealer, when no contractor matches D's
\* customer: automatic companies are never matched (shopify-sync.ts, noNewLinks), and here any
\* other row would match by company.
SyncAddsDealer ==
    /\ Portal
    /\ ~synced
    /\ {i \in Live : key[i] # "auto"} = {}
    /\ CanInsert
    /\ synced' = TRUE
    /\ Insert("D", "shopify", AccountEmail, FALSE)
    /\ UNCHANGED <<sheet, imports, redirect, shared, sharedFor, owns, undoneAdmin, undoneOwner>>
    /\ UNCHANGED saves

\* createContractor with the address left blank. An admin adds D only after checking the list.
AdminAddsDealer ==
    /\ ~\E i \in Live : dealer[i] = "D"
    /\ CanInsert
    /\ Insert("D", "none", sheet, TRUE)
    /\ UNCHANGED <<sheet, imports, redirect, shared, sharedFor, owns, synced, undoneAdmin, undoneOwner>>
    /\ UNCHANGED saves

AdminAddsOtherContact ==
    /\ ~\E i \in Live : dealer[i] = "E"
    /\ CanInsert
    /\ Insert("E", "none", "e", TRUE)
    /\ UNCHANGED <<sheet, imports, redirect, shared, sharedFor, owns, synced, undoneAdmin, undoneOwner>>
    /\ UNCHANGED saves

\* Someone shares a listed page's address (a card, a text, a Google listing).
Shares(i) ==
    /\ shared = "none"
    /\ used[i]
    /\ listed[i]
    /\ shared' = address[i]
    /\ sharedFor' = dealer[i]
    /\ UNCHANGED <<used, dealer, key, email, address, listed, phone, city, edited, sheet, imports, redirect, owns, synced, undoneAdmin, undoneOwner>>
    /\ UNCHANGED saves

Done ==
    /\ imports = MaxImports \/ ~CanInsert
    /\ UNCHANGED vars

Next ==
    \/ Import
    \/ EmailChanges
    \/ \E i \in Rows : AdminEditsPhone(i)
    \/ \E i \in Rows : AdminRenames(i)
    \/ \E i \in Rows, w \in {"phone", "city", "address"} : AdminStartsSave(i, w)
    \/ AdminFinishesSave
    \/ BrandStartsSave
    \/ BrandFinishesSave
    \/ ProAccountOpensPortal
    \/ MovesToRealCompany
    \/ SyncAddsDealer
    \/ AdminAddsDealer
    \/ AdminAddsOtherContact
    \/ \E i \in Rows : Shares(i)
    \/ Done

Spec == Init /\ [][Next]_vars

\* Whose page an address opens: the row that has it, else (Fixed) the row it redirects to.
Opens(s) ==
    IF \E i \in Live : address[i] = s THEN dealer[CHOOSE i \in Live : address[i] = s]
    ELSE IF redirect[s] # 0 THEN dealer[redirect[s]]
    ELSE "nobody"

\* Rules
\* A dealer never ends up with two pages: contractor rows Crazy Seal keeps for them, listed or not.
\* (Refined 2026-12-05: an automatic company, key "auto", is a Pro account's own workspace: never
\* listed, never matched by the sync or the import, and gone once the account moves to its real
\* row, which AutoGoesWhenMoved checks. A sheet row the import put on an automatic company counts:
\* its key is the sheet's then.)
OnePagePerDealer == \A d \in Dealers : Cardinality({i \in Live : dealer[i] = d /\ key[i] # "auto"}) <= 1
\* Once D's account works in a real contractor, no automatic company of D's is left behind.
AutoGoesWhenMoved == (owns # 0 /\ key[owns] # "auto") => \A i \in Live : ~(dealer[i] = "D" /\ key[i] = "auto")
\* A later import never undoes an admin's change.
AdminEditsStick == ~undoneAdmin
\* A later import never undoes a change the contractor made in the brand studio (brand-actions.ts).
OwnerEditsStick == ~undoneOwner
\* An address someone shared keeps opening that contractor's page.
SharedLinksKeepWorking == shared = "none" \/ Opens(shared) = sharedFor
\* No two pages have the same address.
AddressesUnique == \A i, j \in Live : i # j => address[i] # address[j]
====
