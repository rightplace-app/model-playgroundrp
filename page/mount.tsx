import { createElement } from "react";
import { defineApplet } from "@rightplace/applet-sdk/v2";
import App from "./App.js";
import "./model-playground.css";

export const { mount } = defineApplet({
  id: "@rightplace/model-playground",
  bundleId: "rightplace.model-playground",
  methods: [],
  entities: [],
  events: [],
  resourceTypes: ["rightplace.model-playground.playground"],
  render: ({ ctx, tabPath }) => (tabPath === "settings" ? null : createElement(App, { ctx })),
});
