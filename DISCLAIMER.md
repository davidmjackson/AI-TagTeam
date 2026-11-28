# Disclaimer and data notice

Last reviewed: 28 November 2026. This page is information, not legal advice. If you use
TagTeam in a business or on other people's data, check your obligations with a lawyer.

## Use at your own risk

TagTeam is free software under the [MIT licence](LICENSE), provided "as is", without
warranty of any kind. The authors are not liable for any loss or damage arising from its
use, including:

- decisions or code changes made on the strength of a debate;
- data sent to OpenAI or Anthropic, or read by Codex, including files outside your repo;
- usage of your ChatGPT or Claude plan;
- errors, outages or changes in Codex, Claude Code, ChatGPT or their terms.

A debate is advice from two AI systems. It can be wrong, it can be steered by content in
the repo, and an agreement between them is not a review by a person. You are
responsible for what you do with it.

## Your data goes to OpenAI

When a debate runs, the Codex CLI sends content to OpenAI under **your own ChatGPT
account**. That includes the debate text and whatever Codex chooses to read. Codex can
read any file your user account can, not only the repo.

- OpenAI's terms and privacy policy for your ChatGPT plan apply, not TagTeam's.
- On personal ChatGPT plans, OpenAI may use your content to train its models unless you
  turn off "Improve the model for everyone" in ChatGPT's data controls. Check that
  setting, and how it applies to Codex, before using TagTeam on code you care about. See
  [OpenAI's data controls FAQ](https://help.openai.com/en/articles/7730893-data-controls-faq).
- Claude Code sends its side of the debate to Anthropic under your Anthropic account and
  Anthropic's terms.

TagTeam itself runs on your machine. It has no server, collects no telemetry, and sends
nothing to its authors.

## Personal data (GDPR)

If a repo contains personal data, such as customer records, names or emails in fixtures,
logs or exports, running a debate on it sends that data to OpenAI. You decide to point
TagTeam at the repo, so you are responsible for having a lawful basis and any agreements
you need. Do not use TagTeam on repos holding personal data or secrets unless you have
checked that you may.

## EU AI Act

Regulation (EU) 2024/1689, as amended by the Digital Omnibus on AI, Regulation (EU)
2026/1744.

- **What TagTeam is.** A free, open-source tool that contains no AI model. It relays a
  debate between two general-purpose AI models made by others: Claude (Anthropic) and
  ChatGPT (OpenAI). Those models' own obligations rest with their providers.
- **Intended use.** Developers reviewing their own software decisions. It is not intended
  for any prohibited practice (Article 5) or high-risk use (Annex III), such as
  decisions about people's employment, credit, education or access to services. Do not
  use it for them.
- **Transparency (Article 50).** The free and open-source exemption in Article 2(12)
  does not cover Article 50, which has applied since 2 August 2026. TagTeam labels its
  output: every transcript opens with a notice that it is AI-generated and names both
  systems. ChatGPT's replies reach Claude marked as AI output. If you publish a
  transcript, keep that notice.
- **Your obligations.** If you use TagTeam at work, you may count as a deployer of the
  underlying AI systems, with duties such as AI literacy for your staff (Article 4). The
  authors cannot assess that for you.

The authors have not had TagTeam's classification under the Act legally assessed. In
particular, whether a tool that only relays third-party models is an "AI system" under
Article 3(1) is unsettled. These notes describe how TagTeam is built and used, not a
certification of compliance.
