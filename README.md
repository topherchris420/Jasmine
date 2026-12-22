# Jasmine

**Ask your handbook. See exactly where it says so.**

<p align="center"><a href="https://jasmine-six-phi.vercel.app/answer-desk.html"><img src="docs/images/ask-handbook.png" alt="The question “I’m sick and I’m on shift tomorrow morning. What do I do?” with a short answer on the left. On the right, page 2 of the employee handbook is open with the sentences behind the answer highlighted." width="100%"></a></p>

### [Try it with a sample handbook](https://jasmine-six-phi.vercel.app/answer-desk.html)

No account and nothing to install. The sample replays answers recorded from a real model.

<br>

A new employee asks a question in plain English. Jasmine reads your handbook, checklists and PDFs, gives a short answer, and puts the passage it came from next to it.

When two documents disagree, Jasmine shows both and doesn’t choose. When none of them answers, Jasmine says so.

<p align="center"><a href="docs/images/ask-handbook-demo.mp4"><img src="docs/images/ask-handbook-demo.gif" alt="Three questions to the sample handbook. An expense deadline: two documents disagree, and both passages are shown. Parental leave: the documents don’t answer this. Using a phone on the shop floor: the answer from page 4, then the handbook opened at the highlighted passage." width="100%"></a></p>

<p align="center"><sub>The sample, replaying recorded answers. <a href="docs/images/ask-handbook-demo.mp4">Watch the video</a> (20 seconds).</sub></p>

## Use your own documents

You need [Node.js 24](https://nodejs.org/) and a model. [Ollama](https://ollama.com/) runs one free on your computer.

```bash
git clone https://github.com/topherchris420/Jasmine.git
cd Jasmine
npm ci
ollama pull llama3.2
npm start
```

Open **[127.0.0.1:8787/ask](http://127.0.0.1:8787/ask)**, drop in a handbook and ask. LM Studio, llama.cpp, vLLM and hosted providers work too; choose one under **Models**.

To let your team ask, choose **Share with your team**. They get a link to a page that can only ask questions and read the sources. The [pilot guide](docs/ANSWER_DESK.md) takes one team through setup, sharing and the first week.

## Privacy

- Documents, questions and answers are stored in Jasmine’s data folder on the computer that runs it.
- With a local model, nothing is sent anywhere else.
- With a hosted model, Jasmine names the host and asks before it sends a question or a passage.
- Documents are only reading material. The model that reads them is given no tools, so text in a document can’t run anything or change a file.

## Limitations

- **Read the passage.** Every quote is checked letter for letter against the document. The short answer above it is a model’s summary, and a model can still misread.
- Differences in amounts, times and deadlines are found by comparing the cited passages directly. Other contradictions depend on the model noticing them.
- Small models sometimes miss an answer that is there. A larger one misses fewer.
- Scanned pages have no text to read. Jasmine tells you which pages those are; run them through OCR first.
- PDFs give a page number. Word and Markdown files give a section heading, because they have no fixed pages.

[What was tested with a real model, and what was tested with fixtures](docs/ANSWER_DESK.md#what-has-been-tested)

## The rest of Jasmine

The answer desk is one workflow, and you can open it, change it and inspect every run. Jasmine Studio builds others: describe one, review the plan, test each step and decide when it goes live. [Read the Studio guide.](docs/GUIDE.md)

[Operations](docs/OPERATIONS.md), [Vercel hosting](docs/VERCEL.md), [integrations](docs/INTEGRATIONS.md), [capabilities](docs/CAPABILITIES.md), [benchmarks](docs/BENCHMARKS.md), [SDK](sdk/README.md) and [who Jasmine is](docs/SELF.md).
