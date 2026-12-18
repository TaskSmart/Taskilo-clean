import { beforeEach, expect, it, vi } from "vitest";
import { hapticImpact, hapticSelection } from "./native/haptics";
import { actionPressHandler, selectionChangeHandler } from "./native/native-control-actions";

vi.mock("./native/haptics", () => ({ hapticImpact: vi.fn(), hapticSelection: vi.fn() }));
beforeEach(() => vi.clearAllMocks());
it("only active actions produce one impact and invoke the action", () => {
  const action = vi.fn();
  expect(actionPressHandler(true, action)).toBeUndefined();
  actionPressHandler(false, action)!();
  expect(action).toHaveBeenCalledOnce();
  expect(hapticImpact).toHaveBeenCalledOnce();
});
it("only changed enabled selections produce one tick", () => {
  const change = vi.fn();
  selectionChangeHandler<string>("one", true, change)("two");
  selectionChangeHandler<string>("one", false, change)("one");
  expect(change).not.toHaveBeenCalled();
  expect(hapticSelection).not.toHaveBeenCalled();
  selectionChangeHandler<string>("one", false, change)("two");
  expect(change).toHaveBeenCalledExactlyOnceWith("two");
  expect(hapticSelection).toHaveBeenCalledOnce();
});
