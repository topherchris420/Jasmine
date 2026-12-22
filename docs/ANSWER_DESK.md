# Ask your handbook

A pilot guide for one team. Allow about twenty minutes, plus the time your model takes to download.

## Set it up

1. [Download Jasmine](https://github.com/topherchris420/Jasmine/archive/refs/heads/master.zip), unzip it, and move the folder somewhere it can stay.
2. Double-click **Start Jasmine.command** on a Mac, or **Start Jasmine.bat** on Windows. On Linux, run `sh "Start Jasmine.command"`. Keep the window that opens; closing it stops Jasmine.
3. Choose **Use the sample handbook** and ask one of the suggested questions. Compare the highlighted sentence with the answer. Then ask about parental leave, which the sample doesn’t cover.
4. Choose **Add your documents** and add two or three that people ask about. The sample goes away by itself.
5. Ask five questions you already know the answers to, and open the source each time. Do this before you share anything.

**The first start** takes a few minutes. If Node.js 24 isn’t on the computer, Jasmine downloads a copy from nodejs.org into its own folder and checks it. It then helps you install [Ollama](https://ollama.com/), offers to download two free models (about 2.4 GB together) and opens the page.

**Your computer will ask you to confirm it once,** because Jasmine isn’t signed with Apple or Microsoft yet. On a Mac, open **System Settings**, then **Privacy & Security**, and choose **Open Anyway**. On Windows, choose **More info**, then **Run anyway**.

**About the models.** Granite 4 (3B), made by IBM, reads the passages and writes the answer. Nomic Embed Text finds passages by meaning, so “throwing up” reaches the rule about vomiting; without it, Jasmine matches words and misses more. Both are open models under the Apache 2.0 licence, which allows business use. Any model you connect under **Models** works, but the choice matters: see [What has been tested](#what-has-been-tested).

Jasmine reads PDF, Word, PowerPoint, Excel, HTML, CSV, Markdown and plain text. Adding a file with the same name replaces the earlier version once the new one has been read, so last year’s handbook doesn’t show up as a contradiction.

## Share it with one team

Choose **Share with your team**, then **Create the link**. People on the same network can open it on a phone or a computer while Jasmine is running.

The link goes to a second address, such as `http://192.168.1.20:8788`, that has the team page and nothing else. Studio, your settings and your files aren’t on it, and they stay reachable only from your own computer. If your computer asks whether Node.js may accept connections, allow it.

- The link can ask questions and read these documents. It can’t open Studio, change documents, see other people’s questions or run another workflow.
- Anyone who has the link can use it. **Make a new link** stops the old one, and **Stop sharing** turns it off.
- Questions are saved with their answers under **Runs**, along with whether the answer helped. No names are kept. The page tells people that.
- If you change to a hosted model on another host, the link stops answering until you share it again and approve that host.
- The address can change when the computer joins another network. Copy the link again from **Share with your team**.
- `http://` on an office network is not encrypted. To reach people elsewhere, or to run Jasmine on a server, give it a key and HTTPS as [Operations](OPERATIONS.md) describes.

## The first two weeks

**What to fix in your documents**, under the desk, lists questions nobody could get answered, passages that contradict each other, and answers someone said didn’t help. Fix the document and add it again. The entry clears the next time the question is asked. That list is often the most useful result of a pilot.

**How your team uses it** counts the questions asked from the team link each week: how many were answered, how often someone opened the source, and how often people said the answer helped. Your own questions aren’t counted and nobody is named. **Copy the numbers** pastes into a spreadsheet.

Agree before you start what would make you keep it. For example:

| Look at | Keep going if |
| --- | --- |
| Questions each week, divided by the number of people | It’s higher in the second week than the first |
| **Didn’t help**, and wrong answers you find yourself | You check every one, and none could have hurt someone |
| **What to fix** | The list gets shorter, because someone fixed a document |
| The manager | They would be annoyed if you took it away |

## What each result means

| Result | What Jasmine did |
| --- | --- |
| **An answer** | The model quoted a passage, Jasmine found that quote in the document letter for letter, and the summary passed the checks below. |
| **In the document’s own words** | The summary failed a check, or the passage is a list of steps. You see the document instead of a paraphrase. |
| **Your documents disagree** | Two passages give different figures for the same thing, or the model found instructions that can’t both be followed. Both are shown and neither is preferred. |
| **Your documents don’t answer this** | No passage settled it. Jasmine may offer the nearest reading, marked as not an answer. |
| **The model isn’t answering** | You get passages that share words with the question, marked as chosen without AI. |

### How an answer is checked

1. A short set of documents is read whole. A longer one is searched, with your words and with the words a handbook would use for the same thing. The model then judges the best passages one at a time, and only those that answer the question are read together.
2. Every quote must exist in a passage the model was shown. Quotes that don’t are thrown away. If none is left, there is no answer.
3. Jasmine compares amounts, times and durations across the documents itself. This step doesn’t use the model.
4. A passage that doesn’t answer the question by itself is set aside.
5. The summary is rejected if it contains a figure the passages don’t, drops a “not”, or turns a rule into a permission. The model is then asked whether following the summary would mean doing exactly what the rule says.

Every step, prompt and reply is under **Runs**. Open it from **How this was checked**.

## Privacy

- Files, questions and answers are in the data folder, `.jasmine` unless you set `JASMINE_DATA_DIR`. Removing a document deletes Jasmine’s copy of the file. Earlier runs that quoted it stay in **Runs** until your retention setting clears them.
- The page always says where the model runs. When that is somewhere on the internet, Jasmine names the host and waits for a yes. The server enforces this, not just the page.
- Search uses word matching unless you have a local embedding model. A hosted embedding model is never used without asking.
- Demo responses are refused here, because fixed text would look like an answer.

## Limitations

- The passage is the authority. The summary is a model’s wording, and the checks catch many mistakes, not all.
- Contradictions without a figure in them depend on the model. Two passages that use very different words for the same rule can slip through.
- A question that needs several passages combined may get only part of the answer.
- Scans need OCR first. Text inside images, and tables with merged cells, may be missing or out of order.
- It has been tried with English documents.
- There is one desk for each workspace, and everyone with the link sees the same documents. Don’t add anything the whole team may not read.
- On a computer without a graphics card, expect 10 to 45 seconds for each question with a few short documents, and about a minute with a long one.

Don’t rely on it alone where a wrong answer could hurt someone. The passage and the person responsible for it come first.

## What has been tested

**On two published documents Jasmine had no part in.** Granite 4 (3B) and Nomic Embed Text ran through Ollama on a four-core computer without a graphics card. The questions, and what counted as right, were written down before the runs.

| | [FDA food worker handbook](https://www.fda.gov/media/77065/download), 45 pages | [IRS employer guide](https://www.irs.gov/pub/irs-pdf/p15.pdf), 60 pages |
| --- | --- | --- |
| How it was used | To improve Jasmine and choose the model | Run once, after everything else was final |
| The document answers it | 9 of 14 right | 6 of 10 right |
| It doesn’t, and Jasmine said so | 8 of 8 | 4 of 4 |

What went wrong in the other nine:

- Six answers quoted a real passage that was beside the point or left out what was asked. Asked about a bounced payment, it gave the penalty for paying late.
- Two said “your documents don’t answer this” when they did.
- One showed two bonus examples as a contradiction, and they weren’t.

So expect about six in ten questions on a long document to be answered well with this small model, and open the source before acting. Two FDA answers counted as right here failed the automatic check, because they cited a correct page the answer key didn’t list. A typical question took about a minute, and the slowest took almost two and a half.

**The model matters.** On the same FDA questions, LFM3 1.7B gave an answer to 3 of the 8 questions the handbook doesn’t cover. Granite 4 gave none, so it is the one the starter downloads. Larger models haven’t been measured here.

**The sample.** Granite 4 gave the same result and the same source as the recorded answers for all 6 suggested questions, including the contradiction. The answers on the public sample page were recorded from LFM3 1.7B by `scripts/record-desk-sample.ts`. The sample was used while building the checks, so it is easier than your own documents.

**The first start.** The whole path was run on Linux from a fresh copy without Node.js: both models downloaded, the FDA handbook added in a browser (37 seconds to read), a question answered. On a Mac with an Intel processor and on Windows, an automatic test starts Jasmine and opens the page, but doesn’t download the models. A Mac with Apple silicon has not been tried.

**With fixtures.** The automated tests use a scripted stand-in for the model. They show that Jasmine’s checks hold whatever a model says: made-up quotes, wrong page numbers, changed figures, conflicts, missing answers, replies that aren’t JSON, instructions hidden in documents, a model that is offline, and consent before hosted requests. They say nothing about how good a model’s answers are.

**Not tested.** Hosted models and LM Studio with this desk (they use the same connections as the rest of Jasmine), handbooks of hundreds of pages, languages other than English, and a real team. No pilot has been run yet.
