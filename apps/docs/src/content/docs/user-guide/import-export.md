---
title: "Importing and exporting"
sidebar:
  order: 8
---

## Import (Administrators)

Go to **Import** and choose a file. The types it refers to must already exist in the metamodel.

- **CSV:** one type per file. Choose whether its rows are **Objects** or **Relationships**, then say where each column goes. For objects, choose how to **Match existing objects**, by name or identifier, or create them all. For relationships, choose the source and target columns.
- **JSON or YAML:** a document holding objects and relationships.

**Always start with the dry run.** It reports what would be created, updated, left unchanged or rejected, with the reason for each rejected row, and changes nothing. When you are happy, choose **Import for real**.

Limits and behaviour:

- Files can be up to 500 MB, and the first 1,000 rejections are listed.
- Rejected rows are left out, and the rest are imported.
- Changes to the metamodel wait while an import runs.
- A domain the file names that doesn't exist yet is created.
- An imported object placed inside a parent also gets the relationship described in [Put one object inside another](/docs/user-guide/objects/#put-one-object-inside-another). If that can't be created, the object still imports and the relationship is listed as rejected.
- Diagrams and the metamodel in a document aren't imported, so an export moves only to a workspace with the same types.

## Import from LeanIX (Administrators)

First turn on **Use the LeanIX connector** and connect LeanIX in [Settings](/docs/user-guide/settings/). The metamodel must also suit LeanIX: if it doesn't, **Import** says so and what is missing, and importing stays off. The **LeanIX v4** model from [flow-models](https://github.com/flow-ea/flow-models) has everything needed. A metamodel without the two attributes below can gain them with **Add the missing attributes**.

1. Go to **Import**, and under **Import from LeanIX** choose **Read from LeanIX**. Nothing changes yet.
2. Untick what you don't want. Objects are listed by type with subtypes beneath them, and relationships by the type they start from. Unticking a type includes its subtypes, and opening a row lets you choose individual items. **Find** searches a column. Anything the metamodel can't hold is listed at the bottom.
3. Choose **Run a dry run**, read the report, then choose **Import for real**. Changing what is ticked means running the dry run again.

Each object gets its name, its **Description**, and its status from the fact sheet's current lifecycle phase. Its subtype comes from the fact sheet's category. Its **LeanIX fact sheet** attribute links to the source, and **Open** beside it takes you there. No other attributes are imported, and neither are fact sheets archived in LeanIX.

A relationship can only be chosen while both of its objects are being imported. Unticking an object or a whole type removes the relationships that rely on it, and ticking it again brings them back. An object whose parent isn't being imported still imports, without that parent. With the **LeanIX v4** model, a parent also creates an **is parent of** relationship.

Importing again updates objects it recognises by that link, and never deletes anything. To add a relationship between objects you imported earlier, tick both of them again.

## Export

| What | Where |
| --- | --- |
| Objects or relationships as CSV | **Export CSV** on the Catalogue or Relationships page |
| Impact analysis as CSV | **Export CSV** on the object page |
| A diagram as a picture or JSON | **Export** on the diagram |
| The metamodel as JSON or YAML | **Metamodel** > **Import and export** |
