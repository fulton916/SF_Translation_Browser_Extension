# SF Translation Locator (Chrome extension)

Right-click any text in Salesforce (or point at it and press **Alt + Shift + T**) and see **where its
translation lives**. It checks Custom Labels, Rename Tabs and Labels, Translation Workbench (Translate
and Override), and Data Translation. Each result shows the click path. Results that have a translation
screen also show a **Go to translation** button. It opens that screen and fills in the language and
filters. You type the translation and click Save.

**Roadmap:** [open features](https://github.com/fulton916/SF_Translation_Browser_Extension/issues?q=is%3Aissue+is%3Aopen+label%3Aenhancement)

## Demo

[![Four scenes: a custom field label opens Translation Workbench, a standard field opens Rename Tabs and Labels, a tab title opens its Custom Label, and a text Owned by Salesforce has nothing to translate](https://github.com/fulton916/SF_Translation_Browser_Extension/raw/main/media/sf-translation-locator-tour.gif)](https://github.com/fulton916/SF_Translation_Browser_Extension/blob/main/media/sf-translation-locator-tour.mp4)

Click the picture for the full-quality video (98 seconds, no sound): Translation Workbench, Rename Tabs and Labels,
Custom Labels, and text Owned by Salesforce. The web address is a placeholder. Setup loading is replaced by still
pages with fades, and the scroll to the row is added: the extension goes straight to the row.

## Install (developer mode, about 2 minutes)

1. Get the zip. From GitHub: open
   [the Releases page](https://github.com/fulton916/SF_Translation_Browser_Extension/releases/latest) and,
   under **Assets**, click `SF-Translation-Locator-<version>.zip`. Use that file, not "Source code (zip)".
   If someone sent you the zip, use that instead. Unzip it into a folder you will keep: Chrome loads the
   extension from that folder, so moving or deleting it removes the extension. Inside is a folder named
   `SF-Translation-Locator`. That is the folder to pick in step 4.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right). On a company-managed Chrome, IT policy can block Developer
   mode or **Load unpacked**. If so, ask IT.
4. Click **Load unpacked** and pick the `SF-Translation-Locator` folder (the one that holds `manifest.json`).
   "Manifest file is missing" means you picked the folder above it.
5. Pin the extension: puzzle-piece menu → **SF Translation Locator** (a grey letter icon). Clicking it
   opens a menu: **Check this page**, **Missing translations report** and **Test log**. **Turn on for Experience
   Cloud sites** is there too until you use it. It is optional: Chrome then asks for access to `my.site.com` pages.
6. In Salesforce (tabs that were already open work too, without a reload), highlight a word, right-click, and choose **Find Salesforce translation for "..."**.
   With nothing highlighted, right-click the text and choose **Find Salesforce translation for this text**,
   or point at it and press **Alt + Shift + T** (**Option + Shift + T** on a Mac).

To update to a newer version: download the new zip from the Releases page and unzip it over the same
folder (replace the files). Click reload on the extension in `chrome://extensions`. Open Salesforce tabs
get the new version without a page reload. A panel left open from before stops working: close it and look the text
up again. The version shows at the bottom right of every panel.

## Requirements

The extension is off in incognito windows, and Chrome offers no **Allow in Incognito** switch for it: there it would read and
save with the normal window's sign-in, which can be another user. To work as a second user, use a separate Chrome profile.

Log in to Salesforce. Your user needs:

- **API Enabled**: for every lookup.
- **View Setup and Configuration**: for custom labels, validation rules, paths and path guidance,
  Lightning App Builder text, and picklist value sets. Without it, those answers are missing from the panel.
- **Manage Translation**: to save or remove a custom label translation in the panel (**Edit translations**) or the
  report, in any language. A user without it who is set up as a translator for a language (Setup → Translation
  Language Settings → Edit the language → Translators), with View Setup and Configuration, saves custom label
  translations in that language only. For any other language the panel shows "Saving needs the Manage Translation
  permission, or your user set up as a translator for this language." and nothing is written. Salesforce requires
  View Setup and Configuration for Manage Translation, so a user who can save can also read.
- **Modify Metadata Through Metadata API Functions** (or **Modify All Data**): for what the extension reads or
  saves through the Metadata API. Manage Translation alone is not enough: Salesforce refuses every Metadata API call
  without one of these two. Salesforce requires View Setup and Configuration and View Roles and Role Hierarchy with
  Modify Metadata. It is needed:
  - To save a Translation Workbench translation in the panel (field labels, help text, picklist values, record types,
    actions, validation messages, lookup filter messages, field set labels, Apex sharing reason labels, workflow task subjects, page layout sections, custom tabs, apps). Field items also need read access to that
    field (field-level security). Without the permission, the panel says which one is missing and nothing is saved.
    Tested on a Developer Edition org with a Minimum Access user.
  - To search page layouts and screen flows org-wide.
  - While you view a language other than the org default, to name a page layout section by its master name, to
    confirm a translated validation message and to name a renamed Pipeline Inspection metric. Without it, the section
    card names the text you pointed at, a translated message under a field lists that field's rules from the page
    area instead of confirming one, and a translated message at the top of the page is not found.
  - For the parts of the missing translations report that come from the Metadata API (for example field labels and
    picklist values). Without it, the report says those parts were not checked.
- **View Setup and Configuration** also reads In-App Guidance prompt texts, Forecasts custom columns and Timeline
  names, in the panel and the report.
- **Customize Application**: to search custom buttons and links, and to read renamed Pipeline Inspection metric
  names, in the panel and the report.
- **View All Data**: for the report to find custom fields on standard objects.

When a source can't be read, the panel and the report name the permission it needs. Each was tested on a Developer
Edition org by giving a Minimum Access user one permission at a time (December 2026); Timeline names and Pipeline
Inspection metric names, which that edition lacks, on a Health Cloud org.
- Salesforce gives the same answer for a feature the org does not have and one your user can't use. With Modify
  Metadata, the extension asks which features the org has, and says nothing about one it does not have. Without it, the
  note says "or this org does not have the feature".
- Product specification types, identity verification fields and Decision Explainer messages need access that comes with
  the feature's license, so their note names no permission.
- **Switch my language** needs no extra permission: tested as an admin and as a Minimum Access user. When Salesforce
  refuses the save (for example a validation rule on User), the panel shows the reason and nothing is written.
- For **Go to translation**, the permissions of the screen it opens. When your user can't use that screen in the
  language you picked, the card has no Go to translation button: it says which access to ask for, and **Copy request
  for admin** copies a message with the text, the place, the language and that access. The report and the Check this
  page tab say it once at the top, and their rows say "No access". When the extension can't tell, the button stays, and
  a screen Salesforce refuses says the same.
  - Translation Workbench: enabled in the org, plus **Manage Translation** (or you are set up as a
    translator for the target language).
  - Custom label translations: **Manage Translation**, or you are set up as a translator for the target language.
  - Rename Tabs and Labels: **Customize Application**, or you are set up as a translator for the target language (with
    View Setup and Configuration). Opened as a French translator on a Developer Edition org (December 2026): French opens
    for editing; German and the org default language answer "Insufficient Privileges".
  - Data Translation (record data): **Manage Translation** and **Create Documents** to export and import
    the translation files. Finding a record's text needs **Read** access on its object (e.g.
    Product2). Turning data translation on for a field needs **Customize Application** and
    **Modify All Data**.

## Reading the panel

**By keyboard:** Alt+Shift+T puts the focus in the panel. **Tab** moves through it and **Escape** closes it, and the focus
goes back to where it was. In the editor, a translation you typed but did not save takes a second **Escape**. A screen
reader hears the search, the result and each save. A right-click leaves the focus on the page.

Each card is one place the text can come from. The best answer is first.

The **badge** (top left of a card) says who can change the text:

| Badge | Meaning |
|---|---|
| Owned by Salesforce | Salesforce writes and translates this text. There is nothing to do. |
| Admin work required to translate | An admin must change the setup first (the card lists the steps), for example move the text into a Custom Label. Then it can be translated. |
| Custom Labels, Rename Tabs and Labels, Translation Workbench, Workbench Override (package), Data Translation (record data), Custom translation object | Translate it in that tool. |
| Page context | The page area you pointed at, when no text in the org matched. |

The **tag** (top right) says how the card was found, strongest first:

| Tag | Meaning |
|---|---|
| Confirmed Location (green) | The page itself shows where this text comes from. |
| Not Translatable (orange card) | Confirmed: Salesforce text, or text that needs admin work first. |
| Same text | A place in your org with the same words. |
| Similar text | A place in your org that shares words with it. |
| From page area | Found from the part of the page you pointed at. |

Lower matches are behind the link **Show N similar texts in your org**. Click it to add those cards.

Buttons: **Go to translation** (only on cards with a translation screen), **Open custom label** (custom label cards: the label's own page),
a button named after the page it opens, for example **Open Custom Labels** or **Open Object Manager** (only on cards with no translation screen, and never on **Owned by Salesforce** cards),
**Copy ...** (the API name or label reference), and **Edit translations** (custom label cards, and Translation Workbench
cards for [the items the panel can save](#edit-a-translation-workbench-translation-in-the-panel)). At the top:
**Check this page** ([every text on the page](#check-this-page)). At the bottom: **Refresh org data** (reload the org's
metadata after a change), **Test log**, **Missing translations** (the org's missing-translations report, the same page
as the toolbar popup's report button), and **Report a problem**.

Opening the report starts nothing: it lists the active languages. Tick the ones to check (**Select all** and **Clear** set them all) and click
**Run report**. Only those languages are read, and each one adds to the time. The line next to the buttons shows what is being read, how far it is and the time
passed. **Cancel** stops the report. One read that gets no answer for 5 minutes is given up: the report names the part it could not check and goes on.
To check other languages later, change the ticks and click **Run again**.

The report checks custom labels, custom field labels and help texts, picklist values (custom fields, global value sets, and
standard picklists such as Lead Source, Opportunity Stage and Forecast Category, by the label Salesforce shows), related list labels, record types,
messages of active validation rules, lookup filter messages (error and informational), page layout sections, object and global quick actions, buttons and links, Classic home page custom links, field set labels, Apex sharing reason labels, workflow task subjects, tabs, Lightning and Classic app names, custom objects' Record Name labels, flow text, renamed Pipeline Inspection metric names, Industries Timeline names, identity verification field labels, Decision Explainer message templates, record alert categories and templates, Data Cloud data connector texts, custom report types (name, description, section names and renamed column names), In-App Guidance prompt and walkthrough texts (title, header, body and button labels), and renamed standard objects and fields. It leaves out Salesforce's own
section names and action labels (Salesforce translates them), page layout sections named "Custom Links", managed package items, Salesforce's standard apps, Salesforce's standard global actions (NewTask, LogACall…), report types Salesforce made that no one changed (flow orchestration, activity and program report types), the In-App Guidance prompts Salesforce ships, and help texts of standard fields.

A custom object's **Record Name** (its Name field label, such as "Widget Name") is a "Field label" row named `<object>.Name`.
**Go to translation** opens Rename Tabs and Labels on that object's page with Record Name marked. Objects without a tab
are on that page too, under Custom Tabs.

**Flow text** (type "Flow text") is the text of each active flow version that Translation Workbench translates: the version label,
a screen's help text, paused message and footer button labels (Next or Finish, Back, Pause), a screen component's label or display
text, help text and error message, a choice's label, input label and error message, stage labels, and the messages of Custom Error
elements. A row is named `<flow API name>.<element>: <what>`, for example `Intake.Ask.Serial_Number: Help Text`, and its Object column
is the flow's label. Only active versions are checked: inactive flows, and flows with no translatable text, add no rows. Salesforce's
Translations metadata holds only a flow's newest version, so a flow with a version newer than its active one is not checked: a warning
names it (check it in Translation Workbench with Flow Version set to the active one). Left out: texts that are only a custom label
(`{!$Label.Name}`, translated in Custom Labels), text templates (Salesforce does not translate them in screen flows), the flow's
definition name (Translation Workbench shows no row for it), screen components' input values, the Loading Message, and Flow Orchestration
stage and step labels. **Go to translation** opens
Translation Workbench → Flow and sets the Flow Type, the flow, the Flow Component, the active Flow Version, the screen and screen component,
and the Aspect, then marks the row.

**Renamed standard objects and fields** (type "Rename Tabs and Labels"): when an admin renames a standard object or field in
the org default language (for example Account Number to "Customer Number"), users of another language keep Salesforce's own name
until the new name is translated in Rename Tabs and Labels. The report lists each renamed object and field, with the new name as its
master text, and a language is missing it when that language has no name for it in Rename Tabs and Labels. It reads the org default
language's Rename Tabs and Labels names from the Metadata API (CustomObjectTranslation): Salesforce keeps a standard object's or field's
name there only when it was changed. A name saved unchanged (the same as the API name in words, such as "Account") is left out. A row is
named `<Object>` or `<Object>.<Field API name>`. **Go to translation** opens Rename Tabs and Labels for the object and language: for
the object, Step 1 with Singular marked; for a field, it clicks Next and marks the field on Step 2. A missing row has **Save**, as
in the panel (see Edit translations): text typed in the row is filled in on that page when Go to translation opens it.

**Pipeline Inspection metric name** (type "Pipeline Inspection metric name") is a name an admin gave a Pipeline Inspection metric
(Setup → Pipeline Inspection Setup → Define How Metrics Are Grouped), one row per renamed metric and language: Translation Workbench →
Pipeline Inspection Metric Configuration. Its Object column names the metric, for example "Pipeline Inspection: Commit metric". An org
without Pipeline Inspection, or with no renamed metric, adds no rows. These rows, and the Forecast Category value rows ("Picklist value",
Opportunity), have no **Save**. Salesforce stores a Forecast Category translation saved through the API, but users see it only after a
translation is saved on the Translation Workbench page (checked in a scratch org, Dec 2026), and the report saves metric names the same
way, so it leaves both to that page. Use **Go to translation**, which marks the row there.

**Timeline name** (type "Timeline name") is the name of each Industries Timeline setup (Setup → Timeline; Health Cloud, Financial
Services Cloud and the other Industries clouds), one row per active setup and language: Translation Workbench → Timeline Object Definition. Its
Object column is "Timeline on <object>". An org without an Industries cloud has no setups and adds no rows. Salesforce's Timeline
component shows the name as typed in every language (checked in a Health Cloud org, Dec 2026), so a translation there changes nothing on
the Timeline itself.

**Product specification type** (type "Product specification type") is the name of each product specification type (Product
Catalog Management, Setup → Product Specification Type), one row per type and language: Translation Workbench → Product
Specification Type. Its Object column is "Product Catalog Management". An org without Product Catalog Management has no types and adds
no rows. Setup → Product Specification Type shows the name as typed in every language (checked in a Health Cloud org, Dec 2026).

**Identity verification field** (type "Identity verification field") is the Custom Field Label of each active field of an identity
verification process (Setup → Identity Verification; Service Cloud for Industries), one row per field and language: Translation
Workbench → Identity Verification Process Custom Field Label. Its Object column is "Verification: <process>". The verify screen and the
search results of a verification flow show this label in the user's language (checked in a Health Cloud org in English and French,
Dec 2026). A field with no Custom Field Label shows its name as typed in Setup, has no Translation Workbench row and adds no report row:
the panel says to set a Custom Field Label first. An org without identity verification adds no rows.

**Explanation message** (type "Explanation message") is the message of each Decision Explainer message template (Setup →
Explainability Message Template; Business Rules Engine in the Industries clouds), one row per template and language: Translation
Workbench → Explainability Message Template, row = the message as typed, tokens such as `{Age}` included. Its Object column is
"Decision Explainer". A translation keeps the tokens as typed: they are filled in when an explanation shows. An org without Business
Rules Engine adds no rows.

**Record alert category** and **Record alert template** (types "Record alert category" and "Record alert template") are the texts of
the org's own record alert categories and templates (Record Alerts in Financial Services Cloud and the other Industries clouds; Setup →
Record Alert Category, Setup → Record Alert Template), one row per text and language: a category's label and description, a
template's label, subject and description (an empty description has no row). Translation Workbench → Record Alert Category or Record
Alert Template, Aspect = the text (Field Label, Description, or Body for a template's subject). The label's row is named by the API
name, the others "<API name>: Subject" and "<API name>: Description". Its Object column is "Record Alerts". The translations are read
from the Translations file (one retrieve), which names each text: the Localization objects do not say which text a translation is. An
org without Record Alerts adds no rows. A record alert's own page and a template's page show these texts as typed in every language
(checked in a Health Cloud org, Dec 2026).

**Data connector text** (type "Data connector text") is a text of one of the org's own Data Cloud data connectors (white-labeled
connectors, Setup → Data Cloud → Other Connectors), one row per text and language: a connector's name, description and support
message; an attribute's label, placeholder, tooltip and error message; an option's label; an error's message (an empty text has no
row). Translation Workbench → Data Connector (Aspect Field Label, Description or Help Text), Data Connector Attribute (Object = the
connector; Aspect Field Label, Input Label, Informational Message or Error Message), Data Connector Attribute Option (Object = the
attribute) or Data Connector Error. A row is named by the part's API name, then the aspect unless it is the label
("SFTL_Feed: Description"). Its Object column is "Data Cloud". The translations are read from the connectors' own files (one
retrieve), which name each text; the Translations file is not used, because it gave an attribute's Input Label translation as its
label too. Translation Workbench shows an error on the connector's Help Text aspect (Dec 2026). The connector picker and connection
form (Setup → Data Cloud → Other Connectors → New) show these texts in the user's language (checked in French in a Trailhead
playground with Data Cloud, Dec 2026). An org without data connectors adds no rows.

**Bot text** (type "Bot text") is each dialog name and message of the org's own Einstein bots, bot templates and bot blocks, one
row per text and language. A bot shows its active version (else its newest). Rows come only for the languages the bot, template or
block talks in (bot builder → Overview → Languages or Conversation Languages): a language the bot does not have is not a missing
translation. Its Object column is "Bot <name>: dialog <dialog>" (or "Bot template …", "Bot block …"). **Go to translation** opens the
dialog's Dialog Translations tab in the bot builder and finds the row; pick the language in the builder's language list. A question's
retry messages and choices are not listed. Bot text has no **Save** here: use **Edit translations** on its card in the panel.

**Messaging component text** (type "Messaging component text") is the name and each text (title, options) of the org's own messaging
components (Setup → Messaging Components), one row per text and language: Translation Workbench → Messaging Component, then the
component and "Messaging Component Name" or "Constant Values". A translation the same as the master text reads as missing: Salesforce
returns an untranslated text with the master text. No **Save** here (**Edit translations** on its card in the panel saves it); **Go to translation** opens the Workbench list. An org without
bots or messaging components adds no rows.

The report lists missing translations by default. **Show** switches to translated items (with their translated text) or both.
The language list also has the org default language (for example English): it lists every checked item once with its master text. Click a column header to sort A to Z, again for Z to A, and a third time for the report order.

**Translate from the report:** a missing row has a text box and **Save** for custom labels and for Translation Workbench items of
the org's own: custom field labels and help texts, related list labels, picklist values of custom fields, global value sets and standard picklists, record types, validation messages, lookup filter messages, layout
sections, quick actions, buttons and links, field set labels, Apex sharing reason labels, workflow task subjects, web tabs, app names, In-App Guidance prompt texts, and flow text. Save writes that one translation with the panel's own save
(custom labels need the Manage Translation permission, or your user set up as a translator for that language; Workbench items need "Modify Metadata Through Metadata API Functions" or
Modify All Data), reads it back, shows it in the Translation column with a **Saved** mark, and counts the row as translated, without
running the report again. A flow text save adds that one text to the flow's translations; the flow's other translations stay. A standard picklist value saved
this way is stored, but users see it only after the next translation changed and saved on the Translation Workbench page; then
the values of that picklist saved from the report show too. The row says so: save the last one there with **Go to translation**. Saves run one at a time, and the cursor moves to the next open box (Ctrl+Enter in the box also
saves). The count under the box shows the characters typed and the limit for that kind of text (the table under the Workbench
editor below); over it, Save is off and the row names the limit. A save that fails shows why on its own row, for example the missing permission, and the other saves go on. Every row keeps
**Go to translation**. Custom object tabs and renamed standard objects and fields save their Rename Tabs and Labels name (#32);
standard fields the org has not renamed have **Go to translation** only. Running the report itself changes nothing in the org.

**Import CSV (many translations at once):** click **Export CSV**, fill in the **Translation** column (in Excel: save as
"CSV UTF-8"; plain "CSV" and files with `;` between cells also work), then click **Import CSV** next to it.
The list next to **Export CSV** picks what goes between the columns: a comma, or a semicolon for Excel set to French,
German, Polish and other regions, where a comma file opens in one column. It starts from your browser's language and
keeps your pick. If a file opens in one column, pick the other one and export again. The file is read
on this computer only. Each row with a translation is matched to a report row by language code, type, object and API name,
and a preview lists them, 500 at a time (**Show more** adds the next 500; the counts are for the whole file), before anything is saved: **New**, **Changed** (the old text struck through), **Same**, and
**Skipped** with the reason (no matching row, a language not in this run, the master text changed since the export, over the
length limit, a type the report cannot save, or a Rename Tabs and Labels name whose language has no gender, article or other
number saved yet). **Save N translations** saves them with the same saves as the row Save: Workbench items in groups (one
Metadata API call holds up to 10 records), Rename Tabs and Labels names and custom labels one at a time, each read back.
Save first reads each of those texts in the org again. One that someone changed (or removed) after your run is **not
overwritten**: its row shows the text the org has now; run the report again, then import again to replace it. After the
save, **Export previous values** gives a CSV of the texts the import replaced, in the import format, so importing that
file puts them back. It is there until you close the preview (the report asks first if you have not exported it), and it leaves out rows that had no text before (an import
removes nothing).
**Cancel** stops before the next group; the result says which rows were saved and why the others were not. If your
session ends during the save, it stops there: the saved rows stay marked, the others show **Not saved: sign in again**.
Sign in to the org again, then import the same file again.

**What changed since the last run:** after each run, the report keeps on this computer (`chrome.storage.local`) which items each
language had and which of them were translated: item names only, not the translations, and nothing is sent anywhere. It keeps the latest
run per org, language and options, compressed, so the runs of many languages in a large org fit in the extension's storage. The next run shows on each language card what changed since then (newly translated, newly missing,
gone), and **Show → Changed since the last run** lists those rows with a **Change** column, which the CSV export also has. A run is
compared only with one that used the same options (**Only what … users can see**, org default language), and only when both runs
read the same parts of the org; otherwise the card says why it is not compared. **Forget earlier runs** removes this org's kept runs.

**Only what [language] users can see** hides rows that no active user with that language (or one of its regional variants,
such as French (Canada) for French) can see. It reads their profiles,
permission sets and permission set groups (with muting applied): object tabs need Read on the object and a visible tab, field
labels, help texts, picklist values and related list labels need Read on the field (a standard picklist value, such as a Lead Source, is hidden only when
none of the fields that share it can be read: Lead, Contact and Opportunity Lead Source and Account Source), and validation and lookup filter messages need Create or Edit on
the object. Record types and renamed standard objects need Read on the object, and renamed standard fields Read on the field: a record shows its record type's name to everyone who can read it, whether or not
they can create records of that type. Layout sections, buttons, links and quick actions need Read on the object and a page layout that
holds them assigned to one of the users' profiles, for any record type (the record you open picks the layout). Custom labels, global
value set values (standard picklist values are scoped, above), list buttons (they show on list views and related lists), objects with no layout assignment, buttons and quick
actions that a Lightning record page of the object lists (Dynamic Actions), global quick actions (the global publisher layout decides where they show), flow text, field set labels (custom pages and components show them), Apex sharing reason labels (a record's sharing details show them), workflow task subjects (who may see the tasks they create decides), app names (app visibility on profiles and permission sets decides who sees them), home page custom links (home page layouts decide who sees them), Pipeline Inspection metric names, Timeline names, identity verification field labels, explanation messages and record alert categories and templates stay, marked "not scoped". Flow text is not
scoped because who sees a flow depends on more than user settings: the Run Flows permission, the flow's own access setting, and the
pages, buttons and actions that start it.
A line per language says how many rows were hidden and for how many users. With no active users in a language, or when the access
cannot be read (a missing permission, an API error), nothing is hidden for that language, and the line says what could not be checked.
When only one part cannot be read (for example field permissions), the rows that depend on it stay.

### Check this page

Click the extension's icon in the toolbar and choose **Check this page**, or click **Check this page** in the panel
(a right-click lookup or Alt+Shift+T on any text opens it). The extension looks up every text the page shows, in
every frame it runs in (Lightning pages, Classic Setup pages in their frame, flow screens), and lists one row per text:

1. A progress line shows while it runs. **Cancel** stops it and lists the texts checked so far.
2. Rows that need work come first: **Admin work required**, and, when you view a language other than the org default,
   texts with no translation in it (**No French translation** on a custom label, **Shows the American English text** on a custom
   field, custom object, record type, custom picklist value or flow text whose text is its master text). Then **No match found**,
   **Found** and **Owned by Salesforce**, each in page order. **Show** lists only one of these kinds, with its count.
3. Each row names its top card (where the text is translated) and has the same **Go to translation** or **Open …**
   button as that card. **Translate into** starts on the language you picked
   last, or, before you pick one, the language you view. **Details** shows the whole card.
   A **No match found** row names the closest text in the org instead; its buttons are in **Details**.
4. **Open in new tab** shows the same list in a full-width tab for long lists: click a status to see only those texts,
   filter by any word, sort by a column, and save the rows you see with **Export CSV** (with the same comma or semicolon list). It is a copy of that check: reload
   the tab as often as you like, and check the page again for a new list. The newest 5 lists are kept until the browser closes.
5. **Check again** reads every text anew. Results are kept 5 minutes otherwise, by text and page (every record of an
   object shares them), and forgotten when you save a translation in the panel.

It reads labels, headers, buttons, tabs, section names, path steps, picklist values and flow screen text. It skips record data:
field values (except picklist values), record names, table cells, links to records, feed posts, typed text,
numbers, dates and addresses. At most 500 texts are looked up, 6 at a time; the panel says when the page shows more.
To test a language, switch to it first (**Switch my language**), then check the page.

### Edit a custom label translation in the panel

1. On a custom label card, click **Edit translations**. The editor reads the label from the org and shows one
   box per active translation language. The label's own language and inactive languages are not offered.
2. Type the translation (at most 1000 characters) and click **Save**. Save is off while the box is empty or unchanged.
3. The panel reads the value back from the org and shows it under the box. Salesforce pages show the new text
   after Lightning refreshes its label cache, which takes a few minutes.
4. To delete a translation, click **Remove**, then **Click again to remove**.

### Edit a Translation Workbench translation in the panel

1. On a Translation Workbench card (custom field label or help text, related list title, picklist value, record type,
   action, validation message, lookup filter message, field set label, Apex sharing reason label, workflow task subject, custom button or link label, custom report type name, In-App Guidance prompt or walkthrough step text (title, header, body, action or dismiss button; not a package prompt), page layout section, custom tab, app, flow text, bot dialog name or message, messaging component text), click **Edit translations**. The editor reads the
   item from the org and shows one box per active translation language. The org default language and inactive
   languages are not offered. A page layout section shows one set of boxes per page layout that has it.
   Picklist values cover custom fields, global value sets and standard picklists such as Lead Source or
   Opportunity Stage: a global value set value is saved once for every field that uses the set, and a standard
   picklist value in its standard value set. A related list title is the **Related List Label** of the lookup
   field on the child object.
   A flow text card (a screen's help text or footer button label, a screen component's label, display text, help
   text or error message, a choice, a stage, a custom error message, the version label) saves the same way as the
   report's **Save** on that row. Salesforce keeps flow translations for a flow's newest version only, so a card of
   an older version (when a newer version is not active yet) keeps **Go to translation** only.
   **Bot texts** (a dialog name or a message of a bot, bot template or bot block, on its card in the bot builder or
   in a conversation) save in the org's Translations file, as the builder's Dialog Translations tab shows them. The
   editor offers only the languages the bot talks in (bot builder → Overview → Languages or Conversation Languages);
   a bot with one language has nothing to translate and no Edit. Salesforce keeps a message's translation only when
   its dialog's name is translated in that language, so translate the dialog name first: the panel says so when it
   is missing. A bot text has no **Remove** (no Translate page holds it): clear it on the Dialog Translations tab.
   A question's retry messages and choices are not cards, and a package's bot keeps **Go to translation** only.
   **Messaging component texts** (the component's name, title and options) save the same way; Salesforce wants the
   component's name with each text, so a save sends its current translation along. Translate the component's name
   first: the panel says so when it is missing.
2. Type the translation and click **Save**. The count under the box shows the characters typed and the limit
   for that kind of text (see the table below). Save is off while the box is empty, unchanged or over the limit,
   and the message under the box names the limit. Only that one translation is saved: the other translations of the object
   or value set stay as they are (Metadata API `upsertMetadata` with that one entry; value sets through
   `GlobalValueSetTranslation` and `StandardValueSetTranslation`).
3. The panel reads the value back from the org and shows it under the box.
4. To delete a translation, click **Remove** under it. Salesforce clears a Workbench translation only on its
   Translate page (an empty value saved through the Metadata API leaves it as it is), so Remove opens that page
   with the language, Setup Component, object and aspect set and the row marked, and the panel lists the steps:
   double-click the translation cell, delete all the text, click **Save**. Back on the panel's tab, the editor
   reads the value again: **No translation yet** and "Removed" once it is gone. **Check again** reads it on demand.
5. Not offered for package items that are translated on the Override page, standard fields Salesforce named (not
   renamed in Rename Tabs and Labels), package global value sets, standard apps, package buttons and links, Home
   page links, and Activity, Task and Event buttons and links: use **Go to translation** for those.
6. **Rename Tabs and Labels names** (object names, a custom object's tab, and standard fields renamed in the org
   default language) save the same way, with **Edit translations** on their card and **Save** on their report row
   (a custom object's tab is its plural name, a standard object its singular). Salesforce takes a name only with
   its language's gender and article (French, German and other languages with grammatical gender), so the save
   sends the ones that language already has. When it has none yet, or an object has no name for the other number
   (singular or plural), the message says so and **Go to translation** opens Rename Tabs and Labels with the
   typed text filled in: pick the gender and the rest there, then click **Save**. German names save the nominative
   case; the other cases keep their text. There is no **Remove**: only the **Reset** link on Rename Tabs and Labels
   clears a name, and it clears all of that object's names in that language.

Length limits of Workbench translations. The panel and the report's **Save** use the same table. Each limit is
the one on Salesforce's own Translate page; for flow texts it is the one the Metadata API enforces. The Metadata
API stores longer object translations (up to 4000 characters) without an error, so the extension stops them
first.

| Kind | Most characters |
|---|---|
| Prompt dismiss button label | 15 |
| Prompt action button label | 25 |
| Prompt title and header | 36 |
| Field label, web tab label, app label, global value set value, Apex sharing reason label | 40 |
| Related list label, record type, layout section, action label, field set label, Rename Tabs and Labels name | 80 |
| Picklist value (custom field or standard picklist), lookup filter message, flow version name, flow stage label, flow custom error message | 255 |
| Button and link label, workflow task subject | 240 |
| Help text | 510 |
| Validation error message | 765 |
| Other flow texts (screen and component labels, help texts, error messages, buttons, choices) | 1000 |
| Bot dialog name or message, messaging component name or text (the Translations file keeps 3000 and refuses more) | 3000 |
| Prompt body | 4000 |

### Switch your Salesforce language

1. In the panel, click **Switch my language**. It shows your user name, your language now, and the languages
   your org offers.
2. Pick a language and click **Switch**. The extension saves it on your own user and reloads the page. All your
   Salesforce pages use the new language.
3. To return, open the panel again (right-click any text), click **Switch my language**, then **Switch back**.
   The extension keeps the language you had before the first switch, in this browser, until you are back on it.

Only the language changes, not the locale (date and number formats).

## Report a problem

In the panel, click **Report a problem**. A report of the lookup is copied. Paste it into an email or chat
to the person who sent you the extension, and add a sentence about what was wrong. Or open the test log
(toolbar icon → **Test log**, or **Test log** at the bottom of the panel), click **Copy all**, and send that.
The **Report a problem** text, **Copy all** and **Download** hold record data, looked-up text and page addresses: do
not paste them in public places.
For a public place, such as a GitHub issue, use **Copy for a public issue**.

## How it works

```
Right-click
(or Alt+Shift+T)
           ─► content.js records the element + its Lightning metadata
               (e.g. data-target-selection-name="sfdc:RecordField.Account.Industry")
           ─► background.js gets your session from the sid cookie (same method as
               Salesforce Inspector), then calls the REST, Tooling and Metadata APIs
           ─► locator.js matches the text against every translatable source and
               decides where each match is translated
           ─► content.js shows a panel with the results and buttons
```

The extension writes to your org only when you click:

- Custom label translations: **Edit translations** (**Save** and **Remove**), **Save** on a report row, and **Import CSV**.
- Translation Workbench translations: **Edit translations** (**Save**), **Save** on a report row, and **Import CSV**.
- Rename Tabs and Labels names: the same three ways.
- Your own language: **Switch my language** (`LanguageLocaleKey` on your own user record, never another user's).

Everything else is read-only.
Org metadata is cached in memory for 5 minutes. A read that failed (signed out, no connection) is not kept: the next lookup reads it again.
Your language is read again on each lookup (cached 15 seconds): after you change it in your personal
settings, the next lookup reads object names, tabs, apps and field labels again in the new language.
Custom label translations are searched per lookup (by text and by matching label, then every language of
each label found), not cached: a large org can have very many of them.

Viewing a language other than the org default, the panel also reads the master labels of the objects in
play (SOAP `describeSObject` with the `LocaleOptions` header in the org default language) and, for a page
layout section header, the section translations (Metadata API `readMetadata` of `CustomObjectTranslation`
`<Object>-<language>`). Translation Workbench lists rows by their master label, so "Find the row" and Go
to translation use it, with the API name; the card still shows the text you pointed at.

## The decision map (what lives where)

This is the core rule set, coded in [src/locator.js](src/locator.js).

| Text you see | Where to translate | Searched |
|---|---|---|
| Custom label value (Apex, LWC, Aura, VF, Flow `{!$Label}`) | **Custom Labels** → label → Local Translations / Overrides | Yes (value and existing translations) |
| Standard object name (Account, Opportunity) | **Rename Tabs and Labels** → Standard Tabs | Yes |
| Custom object name | **Rename Tabs and Labels** → Custom Tabs (master label: Object Manager) | Yes |
| Standard field label | **Rename Tabs and Labels** → object → Edit → Next (step 2). A custom object's standard fields (Owner ID, Record Type ID, Deleted) are Salesforce text. Some labels belong to another object, and its page opens: Account Name on a Contact, Opportunity, Case, Contract or Order (Account); a Case's Contact Name, Phone, Email and Mobile (Contact); Lead Source on a Contact or Opportunity (Lead); Contract Number on an Order (Contract) | Yes (current object) |
| Custom object's Name field label ("Widget Name") | **Rename Tabs and Labels** → Custom Tabs → object → Edit → **Record Name** on that page (no step 2) | Yes (current object) |
| Standard tab (Chatter and others TabDefinition lists) | **Rename Tabs and Labels** | Yes |
| Nav bar standard tab with no object/tab name match (Home, Calendar) | Owned by Salesforce, unless TabDefinition lists it with that name (then **Rename Tabs and Labels**) | From page metadata (`sfdc:TabDefinition.standard-<X>`, nav item `data-id="home"`) |
| Custom field label / help text | **Translation Workbench** → Custom Field | Yes (current object) |
| Person account: a custom Contact field shown on the account (`Color__pc`), its help text and picklist values | **Translation Workbench** → Object **Contact**, row of the Contact field `Color__c` (the Account has no row for it). From a package (`acme__Color__pc`): **Override** with that package | Yes (current object). Edit translations saves on the Contact field; the missing translations report lists it once, under Contact |
| Standard field help text | **Translation Workbench** → Standard Field Help | Yes (current object) |
| Picklist value | **Translation Workbench** → Picklist Value, or → Global Value Set (tree: value set label → values) when the field uses one | Yes (current object). The value set is read from Tooling `CustomField.Metadata` for matching custom picklists, and from `StandardValueSet.Metadata` for a standard picklist you point at (inactive values too) |
| Path step chevron | The path field's picklist value (above); the generic last "Closed" step is Salesforce text | Confirmed for the active path of the record's record type (read from the record). The Closed step is found by its marker (`li[data-target-selection-name=closedPathTab]`), in any language |
| Record type | **Translation Workbench** → Record Type | Yes (current object) |
| Quick action | **Translation Workbench** → Action; feed actions (`FeedItem.*`, e.g. New Note, Post) and standard global actions (NewTask, NewContact, NewCase, NewEvent, LogACall…) are Salesforce text: TW → Action does not list them | Yes (current object) |
| Validation error message | **Translation Workbench** → Validation Error Message | Yes (all objects, master message). Confirmed when you point at the error message under a field (`.slds-form-element__help`) and an active rule of that object has this message. Viewing a language other than the org default, a message under a field that matches no master message gives that object's active rules whose error location is that field (`ErrorDisplayField`, which Salesforce returns as the API name or as the field label): confirmed when the rule's translation in that language (CustomObjectTranslation) is the text, otherwise listed from the page area (the text can also be Salesforce's own required-field message), with the master message in a note. In the error popup at the top of the page (`.slds-popover_error`), a translated message confirms every active rule of the page's objects with that translation |
| Lookup filter error or informational message | **Translation Workbench** → Lookup Filter → Object → Aspect Error Message or Informational Message; the row shows the master message and the Lookup Filter Name (the field's API name without `__c`) | Yes (lookup fields of the objects on the page that have a filter: describe `filteredLookupInfo`, messages from Metadata API `readMetadata` CustomField). Confirmed when you point at the error under that lookup field. Viewing another language, the translated message (CustomObjectTranslation) finds it too. Lightning shows the error under the field on Save; the informational message shows in Classic's lookup search, not in the Lightning dropdown |
| App name | **Translation Workbench** → App | Yes |
| Web / Visualforce / Lightning tab | **Translation Workbench** → Web Tab | Yes |
| Custom button / link | **Translation Workbench** → Button and Link Label | From page metadata. Org-wide: a button or link label of any object (one `WebLink` query) is an exact match |
| Classic home page custom link (Setup → Home → Custom Links, shown in a Links component of the Classic Home tab) | **Translation Workbench** → Button and Link Label → Object **Home**; the row is the link's API name | Org-wide, as a button: its master label is an exact match. Viewing another language, its translation (the language's Translations metadata, `customPageWebLinks`, kept 5 minutes) finds it too. **Go to translation** only; the panel and the report do not save it. The bookmarks of the standard Custom Links component (a name and a URL) are not translatable |
| Field set label | **Translation Workbench** → Field Set → Object; the row is the field set's master label | Org-wide: the label of any field set (one Tooling `FieldSet` query) is an exact match. Salesforce's own pages never show a field set's label; a Visualforce page or a component shows it when its code does (`FieldSet.getLabel()`, in the user's language). Viewing another language, the translated label (each object's CustomObjectTranslation) finds it too |
| Apex sharing reason label | **Translation Workbench** → Apex Sharing Reason → Object; the row is the reason's master label | A record's sharing details (Sharing → Reason column) show it, in the user's language, for access that Apex code gave. Org-wide: the label of any custom object's sharing reason (Metadata API `listMetadata` and `readMetadata` `SharingReason`) is an exact match. Viewing another language, the translated label (each object's CustomObjectTranslation) finds it too. Managed-package reasons are left out |
| Workflow task subject | **Translation Workbench** → Workflow Task → Object → Aspect Subject; the row is the task's master subject | Each task the workflow task creates gets this subject, in the language of the user it is assigned to; tasks already created keep theirs. Org-wide: the subject of any object's workflow task (Metadata API `listMetadata` and `readMetadata` `WorkflowTask`) is an exact match. A translated subject finds it too, in any active language, whatever language you view in (each object's CustomObjectTranslation, read once per org and language). Managed-package tasks are left out. The task's Comment (the other aspect) is not listed |
| Page layout section header | **Translation Workbench** → Layout Section | From page metadata. Also detected on Aura classic record layouts: a `forcePageBlockSection` header (an `h1`–`h6` or `legend` in the path), not a `forcePageBlockItem` field; a custom label with the same text then drops to similar text. Auto-fill opens every layout and lists each copy of the section. Org-wide: the section names of every page layout are searched too, so a header that belongs to another object's layout (a Related Record component) gets that object. Only the names an admin typed are listed there; Salesforce's standard section names ("Account Information", `customLabel` false in the layout) are Salesforce text. Layouts named after a pseudo-object are listed under their object (Close Case Layout under Case, Community Member Layout under User). Viewing another language, a translated header is matched to its master name |
| Flow text (a screen component's label, display text, help text or error message; a screen's help text, paused message or own footer button label; a choice's label, input label or error message; a stage label; a Custom Error message; the version label) | **Translation Workbench** → Flow → Flow Type → the flow → Flow Component ("Screen Component", "Screen Info", "Choice", "Stage", "Custom Error Message" or "Version Name") → the active Flow Version → Screen → Screen Component → Aspect (an input's label is "Field Label", display text "Description") | The card is named as the report's "Flow text" row (`<flow API name>.<element>: <what>`), names the flow and its active version, and **Go to translation** opens the same Workbench list and row as the report. On a Lightning page, the Flow component names the flow, and its active version is read (Tooling `Flow.Metadata`). Org-wide: the active version of each of the org's own screen flows, for a flow that is not on a Lightning page. Viewing another language, a translated flow text is found by its translation too. Without a custom footer label, the navigation buttons are Salesforce text |
| Path guidance ("Guidance for Success") | **Translation Workbench** → Path Step Rich Text (find the row by its raw HTML; the whole block is one translation) | Yes (all paths; a whole list line is enough). Viewing another language, the translated guidance finds the step too (Tooling API `LocalizedValue`, one read per org and language). Confirmed when you point inside the guidance of the record's own path. A custom object's step names the object by its Id (01I…), cut at 80 characters: the step is matched to its path by record type Id, or by object Id and field |
| Report name and description | **Translation Workbench** → Report (Aspect: Name Field Label, or Description) | From the report page header, in any language: the report viewer frame (`/reports/lightningReportApp.app?reportId=00O…`) and `div.report-header`. Also a link to a report (Reports tab lists, a dashboard component's report link). The name and description are read from the Analytics REST report describe (master text). **Go to translation** finds the row by the report's Id, since many reports can share one name |
| Report parts: bucket field, custom summary formula, row-level formula, chart title | **Translation Workbench** → Report Bucket Field, Report Custom Summary Formula (Aspect: Name Field Label), Report Row-Level Formula, Report Chart | A column header by its key (`th[data-column-name]`: a bucket field's developer name, `FORMULA1`, `CDF1`), the summary strip by the formula's text, the chart title by the chart's own title element (`h2[id$=_title]`). A chart is drawn as one picture, so a click on it names its title, plus the bucket field it groups by (its axis title). The rows list the text only: when several reports use the same text, the panel and Go to translation say so. A column that shows a field (`AMOUNT`) is the field's own label: the describe names it (`Opportunity.Amount`) |
| Dashboard title, description, component title and subtitle | **Translation Workbench** → Dashboard (Aspect: Name Field Label, or Description) and Dashboard Component (Aspect: Name Field Label for the title, Title for the subtitle). The component footer: Admin work required to translate (no Workbench row) | From the dashboard frame (`/desktopDashboards/dashboardApp.app?dashboardId=01Z…`): `div.dashboardHeader`, and each component's `article[data-component-id]`. Read from the Analytics REST dashboard describe; Go to translation finds the row by the dashboard or component Id |
| Report type (the line above the report name, the New Report picker) | Custom report type: **Translation Workbench** → Custom Report Type (second list: Custom Report Type, Aspect: Field Label). Standard report type: Owned by Salesforce | The picker row (`div.report-type-picker`, the row header of `tr.datarow`) is matched to the report types the org lists in your language (`/analytics/reportTypes`); the master label of a custom one is read with Metadata API `readMetadata`. When several report types share the clicked label, the panel lists each one and confirms none |
| Report and dashboard folder names | Folders every org has (Public Reports, private folders; their Folder record has no name): Owned by Salesforce. Other folders: Admin work required to translate (Translation Workbench has no folder row) | A folder link (Id `00l…`) on the Reports or Dashboards tab; read with SOQL on `Folder` |
| Buttons and menus of the report and dashboard pages, standard report types, the Reports and Dashboards tabs' list menu (Public Reports, Private Reports, All Folders) | Owned by Salesforce | From the page area |
| Any of the report or dashboard texts above when the report or dashboard cannot be read (no access to the Analytics REST API, a failed call) | The same Translation Workbench page and aspect, from the page area alone | The row is the text you see in the org's default language; in another language the card says to find it by its default-language text. Go to translation still finds a report, dashboard or component row by its Id |
| Your own item in an org with a registered namespace (your prefix, e.g. `acme__SLA__c` in the org whose namespace is `acme`) | The same place as in any other org: **Translation Workbench**, not Override | Yes, with Edit translations. The missing translations report lists it too |
| Anything from an installed package (namespace like `devedapp__`, not your org's own) | **Translation Workbench → Override** (pick the package) | Yes, for Custom Field, Action, Button, Record Type, Validation, Web Tab, Flow, Custom Label |
| Record data: Product / Product Category Name and Description, plus enabled custom fields | **Data Translation**: the record's Translations tab (an admin adds it in Lightning App Builder) | Yes, on record pages; says how to enable it if off |
| Record data in an org-built translation object | That object's related list on the record | Yes: any custom child object with "Translat" in its name |
| Standard button (Edit, Delete) | Owned by Salesforce (Salesforce translates it) | Flagged |
| Text typed into a custom LWC/Aura component or into Lightning App Builder | Admin work required to translate: move the text into a Custom Label | Flagged |
| Lightning App Builder text: field section label, Dynamic Related List label, record page tab title | `{!$Label.X}` → that **Custom Label**; `@@@SFDC…SFDC@@@` / `Standard.Tab.*` / standard related lists → Salesforce text; plain text → Admin work required to translate. A tab of the record page Salesforce provides when an object has no record page of its own (Activity, Details, Related, Chatter) → Salesforce text | Read from the FlexiPage for the section (also on a New or Edit form), list header or tab you point at (any component identifier, also custom ones like `sftl_tab_greeting`). Salesforce's own record page has no FlexiPage: its tag ends `_rec_l_<object>__view_js___lmt___946684800000` and its tabs are `activityTab`, `detailTab`, `collaborateTab`, `relatedListTab`. A custom lookup list (`…__r`) → **Translation Workbench** → Custom Field → Related List Label of the child lookup field. In the standard Related Lists component, the list's title link (`…/related/<relationship>/view`) names the relationship |
| Rich Text component text (Lightning App Builder) | Admin work required to translate: replace it with a component that shows a Custom Label, or one Rich Text component per language with a Component Visibility filter on the user's Language | From the page area (`data-aura-class="flexipageRichText"`) |
| Report chart title (Report Chart component) | Admin work required to translate: set its Label to a Custom Label | From the page area |
| User calendar names in My Calendars / Other Calendars | Admin work required to translate: a user named it; only its owner can change it | From the page area. My Events is told apart by its fixed calendar Id (`input#calendarToggle-03A0000000000000001`), in any language |
| Value in a record field, record name in the highlights panel | Record data, formula output (change the formula), a value missing from the picklist: Admin work required to translate. Auto-number and currency name: Salesforce text. Inactive picklist values go to Picklist Value | When you point at the value, not the label (Details or highlights panel). An event box on the Calendar page (`runtime_calendar-*-event`) gives "Record data: Event subject", confirmed, with no Salesforce text card |
| Salesforce text: path headings (Key Fields, Guidance for Success) and step button, activity timeline, duplicates card, Chatter feed, report chart body, Calendar page (New Event, Today, day headers, My Events, the My Calendars / Other Calendars headings), global header (search) | Owned by Salesforce (Salesforce translates it) | Flagged from the page area, in any language: the step button by `runtime_sales_pathassistantPathAssistantHeader` (the field its text names is listed as context: its label is translated), the headings by an `h2` in `…PathAssistantInfo` / `…PathAssistantFields` |
| Pipeline Inspection (Opportunities → Pipeline Inspection) | Forecast category tiles (Total, Closed Won, Commit, Best Case, Pipeline / Open Pipeline, Closed Lost) depend on Setup → Pipeline Inspection Setup → Define How Metrics Are Grouped. **Single category rollups**: Commit, Best Case and Pipeline show the Forecast Category value: **Translation Workbench** → Picklist Value → Opportunity → Forecast Category (the same translation also changes the Forecast Category field, the Forecasts page columns, list views and reports; Edit translations is not offered there: a Metadata API save of that value set reached users only after a later save on the Workbench page); Total, Closed Won and Closed Lost: Owned by Salesforce. **Cumulative rollups**: a renamed metric is its **Translation Workbench** → Pipeline Inspection Metric Configuration row; a metric nobody renamed has no row yet, and the card says to rename it first (Edit Metric). Change tiles (Moved In, Increased, New…), filters, the Metrics menu, the Inspection / Chart tabs, buttons and the empty-list message: Owned by Salesforce. The heading above the view name is the object name: **Rename Tabs and Labels**. The view name is a list view name: Admin work required to translate (clone the view per language). List column headers are field labels; the columns Pipeline Inspection adds (Alerts, Contacts, Activity, Important) and the Activity chart ("No recent activity") are Owned by Salesforce; other cells are record data. A metric name an admin set in Pipeline Inspection Setup → Define How Metrics Are Grouped: **Translation Workbench** → Pipeline Inspection Metric Configuration, row = the metric name, column "Pipeline Inspection Metric Custom Label" (confirmed) | From the page area (`data-aura-class="runtime_pipeline_inspectorPipelineInspectorHome"`; the view name in `lst-list-view-picker`). A tile is known by its `button[data-api-name]` (`Commit`, `Best_Case`, `Open_Pipeline`, `Closed`, `Closed_Lost`, `Total_Pipeline`; change tiles `Change…`), the same in every language; the rollup is read from `OpportunitySettings.enablePipelineInspectionSingleCategoryRollup` (Metadata API; without access both places are listed as context). A metric tile's text is matched against the org's `PipelineInspMetricConfig` rows (REST query, `MasterLabel`); an org without Pipeline Inspection has none. Viewing a language other than the org default, a tile shows a renamed metric's translation, which `MasterLabel` never holds: the tile card drops to context and the renamed metrics are listed as context. Same-text custom labels and the New quick action drop to similar text |
| Forecasts page (Forecasts tab) | Summary column headers. A custom column (Forecasts Settings → Manage Custom Columns): **Translation Workbench** → Forecasting Column Definition (confirmed, English and translations). With single category rollups a column is a Forecast Category value: **Translation Workbench** → Picklist Value → Opportunity → Forecast Category. Cumulative columns (Closed Only, Commit Forecast, Best Case Forecast, Open Pipeline): Owned by Salesforce | A `th` in `table[data-aura-class=forceVirtualTreeGrid]` inside `runtime_sales_forecasting…`. Custom columns from `ForecastingColumnDefinition` and `ForecastingColumnDefinitionLocalization` (REST) |
| Industries Timeline (Health Cloud and other Industries clouds, a record page's Timeline component) | The name at the top and in its picker: **Translation Workbench** → Timeline Object Definition, row = the name (confirmed, English and translations). The Timeline shows the name as typed in Setup in every language, also when it has a translation: the card says so for a user whose language has one. The line under the name ("All Events • Most Recent Event"): Owned by Salesforce. Setups not read, or no setup with this name: a context card | From the page area: `industries_common-timeline-header`, the name in its `h2` or a `lightning-menu-item` of its picker. Setups from `TimelineObjectDefinition` and `TimelineObjectDefinitionLocalization` (REST); an org without an Industries cloud has neither object |
| Identity verification (a screen flow with Salesforce's identity verification component: the verify screen and the search results) | A field's label: **Translation Workbench** → Identity Verification Process Custom Field Label, row = the field's Custom Field Label (confirmed, English and translations: the page shows the user's language). A field with no Custom Field Label shows its name as typed in Setup: Admin work required, set a Custom Field Label in Setup → Identity Verification Process Field first. The verify screen matches only verifier fields, the search results only result fields. A value, heading or button there: the usual search | From the page area: a `legend > span` in `industries_common-identity-verifier` (a `p` there is the record's value) or text in `industries_common-identity-search`. Fields from `IdentityVerificationProcFld` (with its search step and process) and `IdentityVerificationProcFldLocalization` (REST); an org without the feature has neither object |
| Product specification type (Product Catalog Management) | A type's name: **Translation Workbench** → Product Specification Type, row = the name. On Setup → Product Specification Type: confirmed for the name as typed, the only name that page shows in every language; the card says so for a user whose language has a translation. On any other page, when nothing else confirms the text: the same words as a type's name or as its translation in the user's language (another language's translation: a hidden partial match) | From the page address (`/lightning/setup/ProductSpecificationType/` or its classic `/7zi` frame), else the org-wide search. Types from `ProductSpecificationType` and `ProductSpecificationTypeLocalization` (REST); an org without Product Catalog Management has neither object |
| Record alert category or template (Record Alerts: Financial Services Cloud and the other Industries clouds) | A category's label or description, a template's label, subject or description: **Translation Workbench** → Record Alert Category or Record Alert Template, Aspect = that text (a template's subject is Aspect Body), row = the text as typed. Confirmed on the item's own page: a category's name on a record alert's page (its Record Alert Category field, no "record data" card) and on a template's page, a template's texts on its page, a category's texts on Setup → Record Alert Category. Those pages show the texts as typed in every language: the card says so for a user whose language has a translation. Elsewhere, when nothing else confirms the text (a record alert card shows each alert's own subject and description, which can be a template's words): the same words as a text or as its translation in the user's language (another language's translation: a hidden partial match) | From the page address (`/lightning/r/RecordAlert/`, `/lightning/r/RecordAlertTemplate/`, `/lightning/setup/RecordAlertCategory/` and `/lightning/setup/RecordAlertTemplate/`, the classic `/0qX` and `/2qZ` frames), else the org-wide search. Items from `RecordAlertCategory`, `RecordAlertTemplate` and their Localization objects (REST). A translation's text (label, subject…) is named only in the Translations file: read with one retrieve, for the languages a matched item has a translation in. An org without Record Alerts has none of these objects |
| Decision Explainer message templates (Business Rules Engine in the Industries clouds): Setup → Explainability Message Template, or an explanation on any page | The message: **Translation Workbench** → Explainability Message Template, row = the message as typed (confirmed, English and translations). An explanation with its tokens filled in (`{Age}` → 16) finds its template too, when the words outside the tokens are 8 letters or more; a message with fewer is matched only as typed | Read on that Setup page (`/lightning/setup/ExplainabilityMsgTemplate/`, the classic list `/8U8`) and on any page where nothing else was confirmed (one cached read per org). Templates from `ExplainabilityMsgTemplate` and `ExplainabilityMsgTemplateLocalization` (REST); an org without Business Rules Engine has neither object |
| In-App Guidance prompt or walkthrough (floating, docked, a walkthrough step) | The org's own prompt: **Translation Workbench** → Prompt Version, Aspect = the part you pointed at (Title, Body, Action Button Label, Dismiss Button Label, Header), row = that text; each walkthrough step is its own row. Go to translation finds the row by its PromptVersion Id, so a text many prompts share ("Got it") opens the right row. A walkthrough's Next / Back / Done and its step count ("Step 1 of 2"), and a prompt Salesforce ships: Owned by Salesforce. Prompts not read: a context card | From the page area, in any language: a floating prompt or walkthrough step is `one-floating-panel-content` > `section.slds-popover_prompt`, a docked prompt `force-declarative-docked-content` in `div.slds-docked-composer`; the part by its class (`slds-popover_prompt__heading` / `h3.header`, `lightning-formatted-rich-text.body`, `footerAction`, `lightning-button.dismiss`, `h2.panelTitle`, `progress-indicator`). The text is matched against `Prompt`, `PromptVersion` and `PromptVersionLocalization` (REST), which return only the org's own prompts; the prompt's title tells two prompts with the same button text apart |
| Utility bar item (its button, or the open panel's title) | A label typed in App Manager → the app → Edit → Utility Items: Admin work required to translate (Translation Workbench has no component for it), confirmed with the app and item named. An item with no label of its own (To Do List, History, Notes): Owned by Salesforce. Its button and the open To Do List panel's title show Salesforce's English name in French too, and the card says Salesforce does not translate it. To Do List is found by its component (`runtime_sales_todo_list…`; in the open panel, the component inside `oneUtilityBarPanel`), in any language. An item not found in the org's utility bars: the App Manager context card | From the page area (`oneUtilityBarItem`, the item's component id), then the utility bar FlexiPages: the current app first (`UserAppInfo` → `AppDefinition.UtilityBar`), other apps' bars only when it has no match. The item label is the `label` decorator property |
| Einstein bot dialog name or message, in the bot builder (the canvas, Step Properties, the dialog list, the dialog heading, the Dialog Translations tab), in any language | Not in Translation Workbench: it has no bot component. **Bot builder** → the dialog → the language list at the top → **Dialog Translations** tab → the row (row 1 is Dialog \| Dialog Name, then one Message \| Bot Says row per message, in dialog order). The card names the bot, version, dialog and row, the languages it is translated into, and "message 2 of 3" when a dialog has several. Go to translation picks the language, opens the tab and marks the row. The builder's own text (Next Step, Wait for customer input, tabs, column names): Owned by Salesforce | From the page area (`builder_service_chatbots-*` tags, the bot, version and dialog from the builder's address). The bot is read with one Metadata API retrieve (Bot and Translations), with `ConversationDefinitionDialog` (SOQL) for the dialog Ids; bot messages are not in SOQL. A text the bot does not hold as saved: a context card ("Save the bot, then click Refresh") |
| Bot template or bot block dialog name or message, in the bot builder (Setup → Einstein Bots → Bot Templates or Bot Blocks tab → the template or block) | Not in Translation Workbench. **Bot builder** → the dialog → the language list at the top → **Dialog Translations** tab → the row, the same rows as a bot's. The list and the tab show only once the template or block has a second language (its Overview → Conversation Languages → Add). The card names the template or block, the dialog and the row, and the languages it is translated into. Go to translation picks the language, opens the tab and marks the row; with one language it says to add one first. Salesforce's own templates and blocks (ChatbotStarterTemplate, Agent Transfer Block…) do not open in the builder | From the page area, as for a bot; the template (`templateId`, `1qo…`) or block (`blockId`, `0w0…`, and its `versionId`) from the builder's address. Its API name from Metadata API listMetadata (BotTemplate, BotBlock: not in SOQL), then one retrieve (it and Translations: `botTemplates`, `botBlocks`); `ConversationDefinitionDialog` by `ParentId` (the template, or the block's version) for the dialog Ids |
| Messaging component text (title, option, its name), on its page in Setup (Messaging Components → the component) | **Translation Workbench** → Messaging Component → the component → Object: Constant Values (title, options) or Messaging Component Name, row = that text. Go to translation sets all four lists and marks the row. The page's own headings, field names and buttons: Owned by Salesforce | From the page area (`/scrt_setup/messagingComponent.app`, the component's name in its header, its Id in the address). Read with one Metadata API retrieve (ConversationMessageDefinition and Translations); `ConversationMessageDefinition` is not in SOQL. A constant Salesforce returns with its primary text counts as not translated |
| The agent's conversation (a Messaging Session's or chat transcript's Conversation tab, also in the console) | A message the customer typed, or the agent typed: Record data (not translated). A bot's message: its bot builder row, as above (the bot named as the sender). A messaging component the bot sent: its Workbench row, as above. When the bots, the components or the users cannot be read, the card says which and why, and states nothing about them. "Chat started" and other notices: Owned by Salesforce. The sender name and time under a message: Record data | From the page area (`li.slds-chat-listitem` in `runtime_service_liveagentConversationData`: inbound = the customer, outbound = a bot or an agent, by the sender's name against `BotDefinition` labels; bookend items = notices) |
| Chat pages the extension does not run on | The customer's chat window (Messaging for In-App and Web, Embedded Service) runs on the company's own website or app, and an Experience Cloud site: this extension does not know the chat window's texts there. Its bot and component texts are the same ones as above: look them up in the bot builder or on the component's page | — |
| Upload Files / Or drop files in the Files related list | Owned by Salesforce | From the page area (`forceContentFileDroppableZone`) |
| Picklist value in a dialog | **Translation Workbench** → Picklist Value → the dialog's object | The dialog title names the object; the picklist's options open in a popup outside the dialog |
| Reminder and notification cards in the global header | The card frame is Salesforce text; event subjects and custom notification text in them come from your org | "From page area" |
| Heading of the error popup after a failed save ("We hit a snag.") | Owned by Salesforce | From the page area (`.slds-popover_error` with `.slds-popover__header`, Aura `forcePageError`). The fields and messages listed below it are looked up as usual |

Matching rule: a highlight of 1 or 2 characters matches only the same text. 3 or 4 characters also match
whole words inside a longer text. 5 or more characters also match inside words. A highlight that contains
a whole name of 4 or more characters, at least 40% of the highlight's length, matches that name too:
"Edit Industry" matches "Industry".

Language rule: if you are viewing Salesforce in the org default language, the text is the
**master label**. Change it in Object Manager (or the label itself). Translations go into the
other languages. In another language, cards name the master label (with its API name) for the
Workbench row and for Object Manager.

Salesforce's own text is found by page marker (component, `data-aura-class`, `data-target-selection-name`),
never by its English words, so "Owned by Salesforce" answers work in every language. English words are still
compared in three places with no marker: the step buttons, "Closed" step and "Guidance for Success" of a
`lightning-path` (an LWC path with no path assistant markers), a highlight that starts with the "Guidance for Success" heading (in
another language it matches the step as similar text), and Salesforce's required-field messages under a field
(in another language the field's validation rules are listed as context).

## "Go to translation" (verified in test orgs, Nov 2026)

Salesforce has no documented deep links for these pages. These were found by inspecting the pages.

| Result | Opens | Auto-fill |
|---|---|---|
| Custom label | Setup → Custom Labels → the label's New Translation page (`/01j/e?Parent=<label Id>` inside `/lightning/setup/ExternalStrings/page`), or the existing translation's edit page for that language | Picks the Language (new translation); points at Translation Text with an arrow, "Update this" |
| Standard object / field | Setup → Rename Tabs and Labels → the object's Edit page (`RenameTabStageManager?id=<Object>&l=<lang>` inside `/lightning/setup/RenameTab/page`) | For a field: clicks Next (saves nothing) and points at the field on Step 2 with an arrow, "Update this": the row named by the label the page shows ("Account Record Type", "Phone"), else by the API label |
| Custom object | Setup → Rename Tabs and Labels (`/lightning/setup/RenameTab/home`) | Switches language, opens the object's Edit page (`RenameEntityUi/e`, one page, no Next); the arrow points at Singular, Plural, or for its Name field Record Name |
| Translation Workbench item | Setup → Translate (`/lightning/setup/LabelWorkbenchTranslate/home`) | Sets Language, Setup Component, Object, Aspect (for a flow: Flow, Flow Component, Screen, Screen Component, Aspect); finds the row (pages through the grid; a tree is searched again until it has loaded, up to 15 s) and marks it. Double-click its translation cell to type: a script-opened edit box closed on the next click and lost the text. Path guidance: matches the row's raw HTML, or its text without tags |
| Package item | Setup → Override (`/lightning/setup/LabelWorkbenchOverride/home`) | Same as Translate, plus picks the Package by namespace (warns if two packages share it) |
| Einstein bot text | The bot builder (`/chatbots/botBuilder.app#/bot/dialogs/translations?botId=…&versionId=…&dialogId=…`) | Picks the language in the builder's language list (the primary language can't be picked: it says so), opens the Dialog Translations tab, marks the row by its place (the rows have no primary text when a language is picked). Double-click its translation cell to type, then Save |
| Messaging component text | Setup → Translate | Sets Language, Setup Component (Messaging Component), Messaging Component (by Id, or by name from a conversation) and Object (Constant Values or Messaging Component Name); marks the row |
| Record data | The record page | Clicks the Translations tab, found by its App Builder identifier in any language. If the page has none, says so |

Pick the target language in the panel ("Translate into"). It starts on the language you view, and your pick
stays until you change it or close the browser. Every language, including English, can be picked. The extension never clicks Save. If you switch tabs while
auto-fill runs, it keeps going, and retries a failed step when you come back.

## Test log

Click the extension's icon in the toolbar and choose **Test log** (or use **Test log** at the bottom of the panel) to open the log.
It records each lookup, its top results and the page element behind it (tags, component names, dialog title), each Go to translation, every auto-fill step and message,
and all errors with details. It updates live while you test. **Copy all** gives plain text to send
to the person who sent you the extension. **Download** saves JSON. Both hold every entry, also with **Errors and
warnings only** ticked. Stored only in this browser (last 500 entries); session IDs and URL query strings are removed
before saving.

**Copy for a public issue** gives the same entries without org data: looked-up text, record titles and Ids, names,
email addresses and web addresses are left out. It keeps only the extension's own messages, counts, language codes,
Salesforce error codes, standard object names, page markers and code line numbers. Anything else reads `[left out]`.

## Roadmap

Planned features are tracked one per GitHub issue, label `enhancement` plus a `group: <area>` label
([open feature list](https://github.com/fulton916/SF_Translation_Browser_Extension/issues?q=is%3Aissue+is%3Aopen+label%3Aenhancement)).
Each one gets its own branch and PR.

1. **Phase 1 (done):** identify the source and give the click path + Setup link.
2. **Phase 2 (done):** "Go to translation" opens the exact screen and auto-fills it.
3. **Phase 3:** edit the translation inside the panel.
   - **Part 1 (done):** custom label translations through the Tooling API (`ExternalStringLocalization`).
   - **Part 2 (done):** Translation Workbench translations through the Metadata API (`CustomObjectTranslation`, `Translations`).
4. **Phase 4 (done):** coverage report. List every label with a missing translation per active language.
5. **(done)** Search layout sections, flows, and buttons org-wide (Metadata API `readMetadata`, cached per org for 24 hours).

## Other translation places (not in the extension yet)

Found in Salesforce Help: Knowledge article translations, Experience Builder site languages, Salesforce CMS,
Surveys (Languages tab), Channel Menu labels, OmniStudio multi-language
Omniscripts (they write Custom Labels), and Workbench Export/Import for bulk files.
Most of these show on Experience Cloud sites or in builders. This extension does not look them up.

## Known limits

- **Edit translations** saves custom label translations and the Translation Workbench items listed above. Override
  page items, standard fields Salesforce named (not renamed in Rename Tabs and Labels), package global value sets and
  record data use **Go to translation**.
  A translator-only user (set up as a translator for a language, with View Setup and Configuration, without Manage
  Translation or Modify Metadata) can: save and remove custom label translations in their own languages, in the panel,
  the report row Save and Import CSV. They can't: save custom labels in other languages (the row says which permission
  is missing; an import still saves their own languages' rows), or save any Translation Workbench item in the panel or the
  report (field labels, flow text and the rest), since those saves use the Metadata API: the editor says Modify Metadata is needed, a flow
  card has **Go to translation** only, and the report lists custom labels only and says which parts were not checked.
  **Go to translation** opens the Workbench and Rename Tabs and Labels for them in their own languages only.
  Tested on the Developer Edition org with a French translator (December 2026).
- Fields, picklists, record types, and actions are searched for the object on the current page only. In a
  related list's rows, the child object's field labels are searched too.
- Page layout sections, custom buttons and links, screen flows, field set labels, Apex sharing reasons and workflow task subjects are searched org-wide when the current
  object gives no confirmed answer, or for a section header. That data is read once per org (layouts and flows
  through the Metadata API, which needs Modify Metadata or Modify All Data) and kept 24 hours. The panel says
  how old it is, and **Refresh org data** reads it again. Not included: managed-package layouts and flows
  (the Metadata API returns them empty). Org-wide matching uses the whole text (a section name, a button
  label, a flow text or one line of a rich flow text). The panel shows 5 matches of each of these at first; with
  more, it says how many there are ("5 of 9 field sets shown") and lists the rest on a click.
- Without access to a source (no Modify Metadata, no View Setup, no Customize Application), the panel says so once and names the permission. That source is not
  read again until **Refresh org data**.
- Viewing another language, a translated section header is matched org-wide through each object's section
  translations (Metadata API, read once per org and language). Flow text is matched on its translation too
  (the language's Translations metadata, read for text in a flow and kept 5 minutes); buttons on their master
  text only, except Classic home page custom links, matched on their translation too (the same Translations metadata). A Salesforce standard section name ("Account Information") has no translation
  there: its translated header is not recognised as Salesforce text, and the panel names Layout Section. Field set
  labels, Apex sharing reason labels and workflow task subjects are matched on their translation too (each object's CustomObjectTranslation, read once per org and language).
- Flow text is read from each flow's active version (a flow with no active version: its newest one). Salesforce's
  Translations metadata holds only a flow's newest version, so a flow with a version newer than its active one is
  matched on its master text only.
- Layouts of CaseInteraction, UserAlt and LiveChatTranscriptActive/Waiting are listed under Case, User and
  LiveChatTranscript. Only Close Case Layout (Case) and Community Member Layout (User) were checked in
  Translation Workbench.
- Per lookup, the full value list (inactive values and value sets) is read for at most 4 picklist fields,
  the one you point at first.
- Salesforce text is recognised by page markers, in any language. Two checks still use English words: a
  path guidance highlight that starts with its heading, and Salesforce's required-field messages.
- The record's Translations tab is found by the page metadata (Lightning App Builder's standard
  "Translations" tab title, or a title typed as "Translations"), so auto-fill needs the View Setup permission
  to read the page. A tab with any other title is not found.
- Viewing another language, a renamed Pipeline metric tile is named from its Translation Workbench row
  (Metadata API, needs Modify Metadata or Modify All Data). Without that access, every renamed metric is listed
  as context.
- Path guidance: viewing another language, its translation is matched too, with the same rule as the master text
  (the whole guidance or one whole line; a phrase inside a line is only a guess). The translation comes from
  the Tooling API (`LocalizedValue`, read once per org and language, kept 5 minutes), because the Metadata API
  does not return rich text guidance. Only the language you view is read. If that read fails, the panel
  warns and the master text is still searched.
- Validation messages are matched on their master text. A translated message is found where a failed save shows
  it: under a field (by the rule's error location) or in the error popup at the top of the page (all active
  rules of the page's objects), confirmed through the rule's translation in the language you view. Anywhere else
  (a custom component, a flow, a toast) a translated validation message is not searched.
- Viewing another language, quick action and button rows are named by the text on the page and their
  API name (their master label is not read).
- Chrome's own page translation ("Translate this page", or "Always translate" for a language) rewrites
  Salesforce's text in the page, so the extension sees Chrome's translation, not Salesforce's. When you test
  another language, turn it off for Salesforce: Chrome's translate icon in the address bar → ⋮ → Never
  translate this site.
- Gov Cloud (`.mil`) and China (`.sfcrmproducts.cn`) domains are not mapped yet (#1).
- Experience Cloud sites (`*.my.site.com`) work after one step: click the extension's toolbar button, then **Turn on
  for Experience Cloud sites**, and allow it in Chrome's prompt. Chrome asks only when you click, so an update never
  asks. To turn it off again: `chrome://extensions` → SF Translation Locator → Details → Site access.
  - Works now: the right-click menu, Alt+Shift+T, **Check this page** and the report. They read the org as you, the
    admin, with your sign-in from the org's own `my.salesforce.com` address in the same Chrome. Not signed in there:
    the panel says to sign in. The site user's sign-in is never used.
  - The panel's language ("Viewing in …") is the language the site page is shown in, which can differ from your own. Object
    names in the steps stay in your language, as Setup shows them. **Switch my language** is not offered there.
  - Covered: custom labels, and field labels. The field is confirmed on an Aura site's record pages and in any record form of
    a component (`lightning-record-view-form`, `lightning-record-edit-form`), on Aura and LWR sites. A field label a
    component writes as plain text is found by its words ("Same text"), when the page address names the object: a record
    page or an object's list.
  - A site page inside another website (an embedded chat window) is not looked up: open it in its own tab.
  - Not covered: text typed in Experience Builder (menus, headings, rich text), Salesforce CMS content, a plain-text field label
    on a page whose address names no object, and picklist values, object names and tab names when the site is shown in
    another language than yours.
  - Not covered: sites on the company's own domain (`help.company.com`) and Visualforce sites (`*.my.salesforce-sites.com`).
- Some Setup component names in Translation Workbench vary slightly by org edition. The panel says
  which to pick; if it is missing in your dropdown, check the nearest match.

## Develop (repository collaborators only)

The zip does not hold the tests; this section is for people with access to the repository.

[![Tests](https://github.com/fulton916/SF_Translation_Browser_Extension/actions/workflows/test.yml/badge.svg)](https://github.com/fulton916/SF_Translation_Browser_Extension/actions/workflows/test.yml)

Get the code: on GitHub click **Code → Download ZIP**, or run
`git clone https://github.com/fulton916/SF_Translation_Browser_Extension.git`.
Bugs and test findings: open a [new issue](https://github.com/fulton916/SF_Translation_Browser_Extension/issues/new/choose)
(**Bug report** or **Test finding**) and paste the test log. Labels: `bug`, `test-finding`, `enhancement`.
The repository is public: paste what **Test log → Copy for a public issue** copies, never **Copy all**, a downloaded log or
the **Report a problem** text.

Needs Node.js 22.22.2 or newer (CI uses the newest 22). The first `npm test` installs jsdom, the
simulated page the tests of `src/content.js` run in. The extension itself has no dependencies, and jsdom is not in the zip.

```bash
npm test
```

Tests run on every push and pull request (GitHub Actions). They cover:

- `test/locator.test.js`: matching and classification in `src/locator.js`, using fake org data and cases found while testing.
- `test/sfApi.test.js`: the per-lookup custom label translation query.
- `test/logStore.test.js`: the test log (redaction, size cap, export, the public copy).
- `test/pipeline.test.js`: Pipeline Inspection.
- The other files in `test/`: mostly one test per finding from test runs in a large test sandbox and a Developer Edition org,
  including dialog picklists, the utility bar, the Files upload area, the Alt+Shift+T pointer logic in
  `src/pointerTarget.js` and the auto-fill retry in `src/waitUntil.js`.
- `test/devVersion.test.js`: the code fingerprint used by the auto-reload below.
- `test/releaseZip.test.js`: the release zip below.

### Make a release

Run `npm run zip`. It writes `SF-Translation-Locator-<version>.zip` (the version from `manifest.json`), with one
`SF-Translation-Locator` folder holding `manifest.json`, `src/`, `LICENSE` and `README.md`. Attach that zip to a
GitHub release named `v<version>`, then back up and remove the older release.

### Salesforce API version

`API_VERSION` in `src/sfApi.js` is the version of every Salesforce call, the same for every org. Keep it one release
behind the newest: an org that is not upgraded yet rejects the newest. Raise it about once a year. Then run `npm test`,
compare the report and the org-wide data on the old and new version, and retest by hand: lookups, Go to translation,
saving a custom label translation, saving a Translation Workbench translation, and the language switch.

### Auto-reload while developing

```bash
npm run dev
```

Leave it running. Within 30 seconds of a change to `manifest.json` or anything in `src/`, the extension
reloads itself and puts the new content script into open Salesforce tabs without refreshing them.
Panels that were open stop working: open them again. The server only listens on 127.0.0.1 and writes
`dev.json` (gitignored, not in the zip). Without that file the extension does not poll anything.
After a change to the reload code itself (in `src/background.js`), reload once by hand.

The tests run `src/content.js` in a simulated page: what a right-click sends, the panel's states, and auto-fill on a saved
Translation Workbench page. Rename Tabs, bot, label and Data Translation auto-fill, and everything about layout, are tested
by hand on live Salesforce pages. Record what you test in an issue.

### Files

| File | Job |
|---|---|
| `manifest.json` | Chrome extension setup (permissions, scripts) |
| `src/background.js` | Right-click menu, Salesforce API calls, opens translation pages, writes the log |
| `src/pointerTarget.js` | Picks the element the Alt+Shift+T shortcut describes: the highlighted text, else the element under the pointer (unit tested) |
| `src/pageTexts.js` | Check this page: collects the texts one frame shows and skips record data (unit tested) |
| `src/pageCheck.js` | Check this page: one list from every frame, lookups a few at a time, cache, row status and order (unit tested) |
| `src/panelText.js` | Status names, languages and other words the panel and the Check this page tab share (unit tested) |
| `src/gotoAccess.js` | Whether this user can use the screen Go to translation opens, and the access to ask for (unit tested) |
| `src/csvSeparator.js` | Export CSV: comma or semicolon, by the browser's language until picked (unit tested) |
| `src/checkView.js` | Check this page in a new tab: keeps the finished check; filter, sort and CSV (unit tested) |
| `src/check.html`, `src/checkTab.js` | Check this page in a new tab: the page itself |
| `src/waitUntil.js` | Auto-fill retry: searches again until the Translate page's tree has loaded (unit tested) |
| `src/content.js` | Reads the clicked element, shows the panel, auto-fills Setup pages (partly tested in a simulated page) |
| `src/locator.js` | Decides where each text is translated (no browser code; unit tested) |
| `src/readErrors.js` | Why a source could not be read, in plain words: names the missing permission (unit tested) |
| `src/sfApi.js` | REST, Tooling and Metadata API calls, the write helper (`sfWrite`) and the Workbench save (`saveWorkbenchTranslation`) |
| `src/chatApi.js` | Chatbots and messaging: reads a bot's dialogs and messages and the messaging components, with their translations, from one Metadata API retrieve (unit tested) |
| `src/analyticsApi.js` | Reports, dashboards and report types: reads their describes (Analytics REST) for the lookup (unit tested) |
| `src/labelEdit.js` | Custom label translation editor: requests, plain-word errors, save and read back (unit tested) |
| `src/workbenchLimits.js` | The length limit of each kind of Workbench translation, for the panel, the report and the save (unit tested) |
| `src/workbenchEdit.js` | Translation Workbench editor: which cards can be saved, the languages and values to show, save and read back (unit tested) |
| `src/myLanguage.js` | Switch my language: reads and saves the signed-in user's own language, remembers the one before the first switch (unit tested) |
| `src/popup.html`, `src/popup.js` | Toolbar menu: checks this page, or opens the missing translations report or the test log |
| `src/theme.css` | The colors and fonts of the popup, the report, the Check this page tab and the log, light and dark: the same as Salesforce Capability Pack |
| `src/fonts/` | IBM Plex Sans and Mono, the font files and their license (SIL Open Font License) |
| `src/report.js` | Missing translations report: pure logic, no browser code (unit tested) |
| `src/metadataRetrieve.js` | Report: one Metadata API retrieve for the flow text and web tabs of every language, and reading its zip file (unit tested) |
| `src/reportApi.js` | Report: reads the org (read-only queries, readMetadata, listMetadata and retrieve) |
| `src/reportCompare.js` | Report: what changed since the last run (pure logic, unit tested) |
| `src/reportRuns.js` | Report: keeps the runs to compare with, compressed (unit tested) |
| `src/reportFlows.js` | Report: flow text, from the Translations metadata and each active flow version (pure logic, unit tested) |
| `src/reportPage.js`, `src/report.html` | Report page that shows the result |
| `src/reportSave.js` | Report: which rows Save can write and what it writes, one save at a time (pure logic, unit tested) |
| `src/reportImport.js` | Report: Import CSV: reads Excel's files, matches rows, groups the saves into Metadata API calls (unit tested) |
| `src/orgIndex.js` | Org-wide search data: page layout sections, screen flows, buttons, field sets, Apex sharing reasons, workflow tasks (unit tested) |
| `src/accessScope.js` | Hides rows the chosen language's users can't see: reads profiles, permission sets and layouts (unit tested) |
| `src/sitePage.js` | What an Experience Cloud site page says about itself: its language, its object and record, and the fields in its record forms (unit tested) |
| `src/hosts.js` | Salesforce org page and Experience Cloud site hosts in one list, for the toolbar, the report page, the right-click menu and the API host (unit tested) |
| `src/dataConnectors.js` | Data Cloud data connector texts, read-only, for the lookup and the report (unit tested) |
| `src/recordAlerts.js` | Record alert categories and templates, read-only, for the lookup and the report (unit tested) |
| `src/renameRow.js` | Content script: finds a field's row on Rename Tabs and Labels, Step 2 (unit tested) |
| `dev/reload-server.mjs`, `dev/version.mjs` | Auto-reload server for `npm run dev` and the code fingerprint it uses (`version.mjs` is unit tested) |
| `dev/zip.mjs` | `npm run zip`: the release zip (unit tested) |
| `src/logStore.js`, `src/log.html`, `src/log.js` | Test log storage and viewer |

## License

Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or
distribute this software without written permission. See [LICENSE](LICENSE).

The fonts in `src/fonts/` are IBM Plex, by IBM, under the SIL Open Font License 1.1 (texts in that folder).
