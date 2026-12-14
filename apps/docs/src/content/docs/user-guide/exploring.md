---
title: "Exploring and analysing"
sidebar:
  order: 7
---

**Explore** is a map of the model that isn't tied to any diagram. Find an object to start from, then choose **Expand neighbours** or double-click a card to step outwards. Hover over a card to light up its connections.

![The Explore page, expanded from Order Hub and Customer Portal to their neighbours](../../../assets/screenshots/explore.png)

**Impact analysis** is on each object's page. Choose how many **Hops** to follow and the **Direction**, then **Analyse impact** to see what's reachable. The page shows the nearest 200, and **Export CSV** includes all of them.

**Connections through an interface count as direct.** Where one application provides an interface that another consumes, the object page, impact analysis, Explore, Show related, roll-ups and matrices treat the two as one hop apart, through a derived relationship such as "connects via Interface to". It's marked **Derived** and names the interface it goes through. A matrix shows these cells but can't create them, because you create interfaces by drawing them.

**The Overview page** shows counts, pinned and recent diagrams, the most viewed and most edited, and objects connected to nothing. It can be filtered by domain.
