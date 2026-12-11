"""Which AI provider serves a user (D-134), and which model of it serves a kind.

`provider_for` is the one place that reads `ai_provider` and `ai_owner_provider`, the way
`quota.ai_caps_for` is the one place that reads the caps: the owner account uses
`ai_owner_provider` when it is set, every other account (and an unknown one) `ai_provider`.
Every reader takes the per-request answer from `UserProviderDep`: the consent gate and routes,
the memory list, the adapter factory, the model and the raw-health guard of the service, and the
provider stored with an insight.
"""

from typing import Annotated, Protocol

from fastapi import Depends

from yawmi.auth.deps import SettingsDep
from yawmi.auth.tenant import TenantDep
from yawmi.auth.users import UsersDep
from yawmi.settings import AiProviderName, Settings


class _HasOwner(Protocol):
    @property
    def is_owner(self) -> bool: ...


def provider_for(user: _HasOwner | None, settings: Settings) -> AiProviderName:
    """The provider of `user`: the owner's own when set, else the shared one."""
    if user is not None and user.is_owner and settings.ai_owner_provider is not None:
        return settings.ai_owner_provider
    return settings.ai_provider


def model_for(settings: Settings, provider: AiProviderName, kind: str | None) -> str:
    """The model `provider` is asked for: the weekly one for `weekly`, the daily one otherwise.
    Each provider has its own pair."""
    weekly = kind == "weekly"
    if provider == "groq":
        return settings.groq_model_weekly if weekly else settings.groq_model_daily
    if provider == "deepseek":
        return settings.deepseek_model_weekly if weekly else settings.deepseek_model_daily
    return settings.model_weekly if weekly else settings.model_daily


async def get_user_provider(
    tenant: TenantDep, users: UsersDep, settings: SettingsDep
) -> AiProviderName:
    return provider_for(await users.get(tenant.user_id), settings)


UserProviderDep = Annotated[AiProviderName, Depends(get_user_provider)]
