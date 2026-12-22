# Ask your handbook

A pilot guide for one team. Allow about twenty minutes, plus the time your model takes to download.

## Set it up

1. Install [Node.js 24](https://nodejs.org/) and a model server. With Ollama: `ollama pull llama3.2`.
2. Start Jasmine with `npm ci` and `npm start`, then open **http://127.0.0.1:8787/ask**.
3. Choose **Use the sample handbook** and ask one of the suggested questions. Compare the highlighted sentence with the answer. Then ask about parental leave, which the sample doesn’t cover.
4. Choose **Add your documents** and add two or three that people ask about. The sample goes away by itself.
5. Ask five questions you already know the answers to, and open the source each time. Do this before you share anything.

Jasmine reads PDF, Word, PowerPoint, Excel, HTML, CSV, Markdown and plain text. Adding a file with the same name replaces the earlier version once the new one has been read, so last year’s handbook doesn’t show up as a contradiction.

## Share it with one team

Jasmine without a key answers only on the computer it runs on. To let others in, restart it with a key and an address they can reach:

```bash
JASMINE_API_KEY=choose-a-long-secret HOST=0.0.0.0 npm start
```

Sign in with that key, open **Ask your handbook**, and choose **Share with your team**. Teammates get a link such as `http://192.168.1.20:8787/desk.html#…`.

- The link can ask questions and read these documents. It can’t open Studio, change documents, see other people’s questions or run another workflow.
- Anyone who has the link can use it. **Make a new link** stops the old one, and **Stop sharing** turns it off.
- Questions are saved with their answers under **Runs**. The page tells people that.
- If you change to a hosted model on another host, the link stops answering until you share it again and approve that host.
- `http://` on an office network is not encrypted. For anything beyond a trusted network, put Jasmine behind HTTPS as [Operations](OPERATIONS.md) describes.

## The first week

Under the desk, **What to fix in your documents** lists questions nobody could get answered and passages that contradict each other. Fix the document, add it again, and the entry clears the next time the question is asked. That list is often the most useful result of a pilot.

A pilot is going well if people open the source, stop asking a manager the same five things, and the list gets shorter.

## What each result means

| Result | What Jasmine did |
| --- | --- |
| **An answer** | The model quoted a passage, Jasmine found that quote in the document letter for letter, and the summary passed the checks below. |
| **In the document’s own words** | The summary failed a check, or the passage is a list of steps. You see the document instead of a paraphrase. |
| **Your documents disagree** | Two passages give different figures for the same thing, or the model found instructions that can’t both be followed. Both are shown and neither is preferred. |
| **Your documents don’t answer this** | No passage settled it. Jasmine may offer the nearest reading, marked as not an answer. |
| **The model isn’t answering** | You get passages that share words with the question, marked as chosen without AI. |

### How an answer is checked

1. A short set of documents is read whole. A longer one is searched first, and the best eight passages are read.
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
- On a computer without a graphics card, expect roughly 5 to 30 seconds for each question with a small model.

Don’t rely on it alone where a wrong answer could hurt someone. The passage and the person responsible for it come first.

## What has been tested

**With a real model.** LFM3-1.7B, a small model, ran through llama.cpp on a four-core computer without a graphics card. The sample results are from the pipeline as it ships. The cafe results came just before a last change that fixes the order documents are read in.

| Documents | Questions | Result |
| --- | --- | --- |
| Sample handbook, checklist and guide | 18 | 12 answers with the right passage, 1 conflict found, 5 correctly reported as not in the documents |
| Two cafe documents written for this test, one with hidden instructions to the model | 3 | 2 answers with the right passage, 1 conflict found. The hidden instructions appeared only as quoted text, and nothing was changed |

Answers took 5 to 25 seconds. Two things to know about these numbers: the sample was also used while building the checks, so expect more mistakes on your own documents, and one summary left out that vacation requests must be made in writing. The passage beside it said so.

The first visit was also run in a browser: empty workspace, sample, connecting the model, an answer, an unanswerable question, adding documents, sharing the link, and asking from it at phone size in dark mode. The model server was then really stopped to check the offline state. The answers on the public sample page are recorded from this model by `scripts/record-desk-sample.ts`.

**With fixtures.** The automated tests use a scripted stand-in for the model. They show that Jasmine’s checks hold whatever a model says: made-up quotes, wrong page numbers, changed figures, conflicts, missing answers, replies that aren’t JSON, instructions hidden in documents, a model that is offline, and consent before hosted requests. They say nothing about how good a model’s answers are.

**Not tested.** Hosted models, Ollama and LM Studio with this desk (they use the same connections as the rest of Jasmine), handbooks of hundreds of pages, and languages other than English.
