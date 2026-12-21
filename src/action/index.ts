import * as core from "@actions/core";
import { errorMessage } from "../core/errors.js";
import { runAction } from "./run.js";

try {
  await runAction();
} catch (error) {
  core.setFailed(errorMessage(error));
}
