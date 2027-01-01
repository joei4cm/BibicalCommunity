"""Prepare signing for the generated App target only. Never sign CocoaPods targets manually."""
from datetime import datetime, timezone
from pathlib import Path
import hashlib
import os
import plistlib
import re
import sys
import uuid

BUNDLE = "app.logoshome.shell"


def check_identity(profile, identities):
    # macOS security find-identity identifies installed signing identities by SHA-1.
    available = set(re.findall(r'^\s*\d+\) ([A-Fa-f0-9]{40}) "', identities, re.M))
    allowed = {hashlib.sha1(cert).hexdigest().upper()
               for cert in profile.get("DeveloperCertificates", [])}
    if not allowed.intersection(item.upper() for item in available):
        raise ValueError("No valid signing identity in the imported keychain matches this profile")


def prepare(profile, project, provider_team=None):
    ent = profile["Entitlements"]
    team = profile["TeamIdentifier"][0]
    expiry = profile["ExpirationDate"]
    if not re.fullmatch(r"[A-Z0-9]{10}", team):
        raise ValueError("Invalid Apple team")
    if provider_team and provider_team != team:
        raise ValueError("APNs provider and provisioning profile teams differ")
    if expiry.replace(tzinfo=timezone.utc) <= datetime.now(timezone.utc):
        raise ValueError("Expired provisioning profile")
    if (ent.get("application-identifier") != team + "." + BUNDLE
            or ent.get("aps-environment") != "production"
            or ent.get("get-task-allow") or profile.get("ProvisionedDevices")
            or profile.get("ProvisionsAllDevices")):
        raise ValueError("Expected App Store profile for LogosHome with production push")
    profile_id = str(uuid.UUID(profile["UUID"])).upper()
    bundle = "PRODUCT_BUNDLE_IDENTIFIER = " + BUNDLE + ";"
    if project.count(bundle) != 2 or project.count("CODE_SIGN_STYLE = Automatic;") != 2:
        raise ValueError("Unexpected Capacitor Xcode project")
    project = project.replace("CODE_SIGN_STYLE = Automatic;", "CODE_SIGN_STYLE = Manual;")
    project = project.replace("ProvisioningStyle = Automatic;", "ProvisioningStyle = Manual;")
    project = project.replace(bundle, bundle + f"""
                CODE_SIGN_IDENTITY = "Apple Distribution";
                DEVELOPMENT_TEAM = {team};
                PROVISIONING_PROFILE = "{profile_id}";""")
    options = dict(method="app-store-connect", destination="export", teamID=team,
                   signingStyle="manual", signingCertificate="Apple Distribution",
                   provisioningProfiles={BUNDLE: profile_id},
                   manageAppVersionAndBuildNumber=False)
    return project, options


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    project = Path("ios/App/App.xcodeproj/project.pbxproj")
    profile = plistlib.loads((directory / "profile.plist").read_bytes())
    check_identity(profile, sys.stdin.read())
    patched, options = prepare(profile, project.read_text(), os.getenv("CALL_APNS_TEAM"))
    project.write_text(patched)
    (directory / "export.plist").write_bytes(plistlib.dumps(options))
    print(options["provisioningProfiles"][BUNDLE])
