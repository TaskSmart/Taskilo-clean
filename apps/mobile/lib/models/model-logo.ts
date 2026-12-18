import type { ModelIdentity } from "@rakazo/core";
import { modelMakerId } from "@rakazo/core";
import { modelIdentityLogo } from "@taskilo/brand";

export function modelLogoAsset(model: ModelIdentity) {
  return modelIdentityLogo(modelMakerId(model), model.provider);
}
