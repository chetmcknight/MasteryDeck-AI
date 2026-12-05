<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/drive/1Ds29R1YT1dikD6LrfTFQoWWz2y4ANiNC

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Free-tier generation

The app uses `gemini-3.5-flash-lite` without Google Search grounding. Configure a Gemini key from a project with billing disabled to use the free quota; a model change alone does not move a paid project back to the free tier. The live deployment uses the dedicated `mastery-deck-free-570795` project.

Generate, Regenerate, More, and 10 More use the same free model. Source links are suggested from model knowledge and must be checked independently. Google applies free-tier rate limits and may use free-tier inputs and outputs to improve its products. There is no paid-model fallback.
