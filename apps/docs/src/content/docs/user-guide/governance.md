---
title: "Governance"
sidebar:
  order: 10
---

If you hold the **Governance** role, the main navigation has a **Governance** page with two tabs: **Findings** and **Tasks**. Everyone who governs shares both. An Administrator gives the role, on the **Members** tab in **Settings**, and needs it themselves to see these pages.

A **task** is a check that you write in plain words and an AI carries out. It never changes anything. It lists **findings**, and you decide what to do with each.

## Define a task

1. Open **Governance**, then **Tasks**, and choose **New task**.
2. Choose **What it applies to**:
   - all objects, objects of chosen types, or chosen objects
   - all diagrams, diagrams of chosen types, or chosen diagrams
3. Under **What to check**, write what the AI should look for. **Start from** fills in a ready-made check. **Diagrams that have had their day**, for example, looks for diagrams that are out of date, superseded or no longer useful.
4. Tick any **sources** the AI may read, such as GitHub or Confluence. This is optional. An Administrator sets them up in **Settings**, under **AI Reviews**.
5. Set the **budget**, the most that checking one object or diagram may cost, and choose **Create task**.

Objects are checked one by one. A diagram is checked as a whole: what it shows, when it was last edited, how often it is opened, and which other diagrams show much of the same.

## Run a task

Choose **Run…** beside the task. You first see how many objects or diagrams it checks and the most it can cost. Choose **Start**, and it runs in the background, so you can leave the page. **Recent governance runs** shows its progress and cost. Choose a run's start time to see what the AI read and did.

A run checks 5,000 objects or diagrams at most. If the task covers more, run it again to carry on where it left off.

## Act on findings

| To | Do this |
| --- | --- |
| Make the change a finding proposes | Choose **Apply…**, check what it will do, and confirm. You can correct a name or a text value first |
| Dismiss a finding | Choose **Delete…** and give a reason if you like. The task won't raise it again until the object or diagram changes |
| See what was done before | Set **Status** to Applied, Deleted or Outdated |

An **Observation** proposes no change. Deal with it yourself, then delete it.

Applying an **Obsolete diagram** finding deletes the diagram for good, with its layout and share links. The objects on it stay in the model.
