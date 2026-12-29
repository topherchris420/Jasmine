<div align="center">

# Jasmine

## Build AI workflows you can follow.

Choose the model. Decide what it can read. Test each step before you share it. Jasmine is a local-first workspace for building AI tools you can inspect, from the first draft to the last run.

**You bring the model.** Jasmine has no AI of her own and no cloud service behind her. She answers with a model running on your computer, and helps you set up a free one if you don’t have it yet.

**[Try the sample handbook](https://jasmine-six-phi.vercel.app/answer-desk.html)** · [Meet Jasmine](https://jasmine-six-phi.vercel.app/) · [Install Jasmine](#start-on-your-computer) · [Explore Studio](#build-your-own-workflow)

</div>

## Showcases

### An answer is only as useful as its source.

A new hire asks what to do if they wake up sick before a shift. The Answer Desk puts the reply beside the highlighted rule, so they can read it for themselves. When two documents give different instructions, Jasmine can show both. When it can’t find a passage that answers the question, it says so.

<p align="center"><a href="https://jasmine-six-phi.vercel.app/answer-desk.html"><img src="docs/images/ask-handbook.png" alt="Jasmine’s Answer Desk shows a question about calling out sick beside the highlighted rule on page 2 of the sample employee handbook." width="100%"></a></p>

The sample replays answers recorded from a real model using a fictional handbook. No account or install. Try the expense deadline to see conflicting sources, or ask about parental leave to see what happens when the handbook is silent. [Watch the 20-second walkthrough](docs/images/ask-handbook-demo.mp4).

## Build your own workflow

<p align="center"><a href="https://jasmine-six-phi.vercel.app/first-workflow.html"><img src="docs/images/describe-plan.png" alt="A proposed three-step PDF chatbot workflow beside a checklist of the connected model, knowledge collection, and embedding model." width="900" /></a></p>

*Recorded Studio screenshot from before the blue design; the workflow steps are the same. [Studio guide](docs/GUIDE.md).*

**Start with a plan.** Describe a tool or choose a template in Studio. Review the proposed steps and check which models and documents are connected before you approve it.

**See what ran.** Test the workflow, then open its run to see each step’s inputs, outputs, timing and model. The Answer Desk is itself a workflow you can inspect and adapt.

**Share when you’re ready.** Deploy a workflow from Studio, or give a team on your network a link to ask the Answer Desk questions and read its sources without access to Studio or document settings. The desk surfaces unanswered questions, conflicting passages and answers readers marked unhelpful, so you know what to fix in the handbook.

[Walk through a recorded Studio run](https://jasmine-six-phi.vercel.app/first-workflow.html) · [Studio guide](docs/GUIDE.md) · [Two-week team pilot](docs/ANSWER_DESK.md)

### From a product page to an AR asset

The [Brand to AR asset template](docs/AR.md) reads visual cues from a product page and turns a product photo into a raised relief with a flat back. Preview it in 3D and export GLB or USDZ without a model. It doesn’t build a full 3D replica or publish to an AR platform.

## Start on your computer

1. [Download Jasmine](https://github.com/topherchris420/Jasmine/archive/refs/heads/master.zip) and unzip it.
2. On macOS, open **Start Jasmine.command**. On Windows, open **Start Jasmine.bat**. On Linux, run `sh "Start Jasmine.command"` in the extracted folder.
3. In **Ask your handbook**, try the sample first. Then choose **Add your documents** and ask a question whose answer you already know.

**You need a local model before Jasmine can answer.** First start checks for Node.js 24, helps you set up [Ollama](https://ollama.com/) and offers two free model downloads, about 2.4 GB together. If you skip that, **Set up** in Studio shows how far along you are and does the next step: it notices when Ollama opens, downloads the models, or uses one you already have. The launchers aren’t signed. See [first-run instructions](docs/ANSWER_DESK.md#set-it-up) for macOS and Windows.

<details>
<summary>Start from a terminal or connect a different model</summary>

With [Node.js 24 or newer](https://nodejs.org/) and Ollama running:

```bash
git clone https://github.com/topherchris420/Jasmine.git
cd Jasmine
npm ci
ollama pull granite4:3b
ollama pull nomic-embed-text
npm start
```

Open [the local Answer Desk](http://127.0.0.1:8787/ask) or [Studio](http://127.0.0.1:8787/). To use LM Studio, llama.cpp, vLLM or a hosted provider, connect it under **Models**. See [Connect a model](docs/GUIDE.md#connect-a-model).

</details>

## What stays local

Documents, questions and answers are saved on the machine running Jasmine. Use a local model to keep inference there. If you connect a hosted model, the Answer Desk names the host and asks before sending a question or passage. The model reading your documents has no tools.

A team link grants access to the desk’s documents to anyone who has the link. Share only what that group is allowed to read. Follow the [sharing guide](docs/ANSWER_DESK.md#share-it-with-one-team) before using it beyond your own computer.

## What to check

- **A real quote isn’t always the right quote.** Jasmine checks that a quote appears in the source, but the summary can still misread it. Open the citation before relying on an answer.
- **Some conflicts are easier to catch than others.** Jasmine compares cited amounts, times and deadlines directly. Other disagreements depend on the model. Scan-only pages need OCR first; citations point to a PDF page or, for formats such as Word and Markdown, a section.
- **The benchmark is small.** On one held-out 60-page employer guide, the tested local model answered 6 of 10 answerable questions correctly and abstained on all 4 the guide didn’t answer.

[Methods, results and limitations](docs/ANSWER_DESK.md#what-has-been-tested)

[Operations](docs/OPERATIONS.md) · [Vercel hosting](docs/VERCEL.md) · [Integrations](docs/INTEGRATIONS.md) · [Capabilities](docs/CAPABILITIES.md) · [Benchmarks](docs/BENCHMARKS.md) · [SDK](sdk/README.md) · [About Jasmine](docs/SELF.md)

## Licence

Jasmine is open source under the [MIT License](LICENSE): use it, change it and share it, for work or for yourself, as long as you keep the notice.

A few things inside keep their own terms: the fonts in `public/fonts` (SIL Open Font License) and the bundled [knowledge packs](knowledge/NOTICES.md). The AI model you bring has its own licence too.
