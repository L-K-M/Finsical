# The .rpm carries the files of the .deb. scripts/build-rpm.sh passes their
# directory as payload and the version as deb_version. openSUSE packages the
# bindings that Python loads apart from the libraries, which answer to
# Fedora's package names too. An "or" could pick the bare library, so those
# dependencies ask for openSUSE itself, which always has rpm-config-SUSE.
Name:           finsical
Version:        %{deb_version}
Release:        1
Summary:        Retro virtual aquarium
License:        Unlicense AND LGPL-2.1-or-later AND MIT
URL:            https://github.com/L-K-M/Finsical
Requires:       python3 >= 3.10
Requires:       python3-gobject
Requires:       (python3-gobject-cairo if rpm-config-SUSE else python3-cairo)
Requires:       (girepository-1_0 if rpm-config-SUSE else gobject-introspection)
Requires:       (typelib-1_0-Gtk-4_0 >= 4.12 if rpm-config-SUSE else gtk4 >= 4.12)
Requires:       (typelib-1_0-WebKit-6_0 >= 2.40 if rpm-config-SUSE else webkitgtk6.0 >= 2.40)
# Imports .aiff and .m4a sounds.
Recommends:     (gstreamer1-plugins-bad-free or gstreamer-plugins-bad)

%description
Pixel fish swim in a small floating window shaped like a vintage computer.
Feed them, decorate the tank, breed your own fish and import tanks, fish and
backdrops from the AQUAZONE discs.

%install
mkdir -p %{buildroot}
cp -a %{payload}/usr %{buildroot}/
# Debian keeps games out of /usr/bin; its AppArmor profile stays behind too,
# because only Ubuntu restricts the user namespaces WebKit's sandbox needs.
mv %{buildroot}/usr/games %{buildroot}%{_bindir}
# The staged desktop entry still says Exec=/usr/games/finsical, but Fedora
# has no /usr/games and openSUSE installs nothing there either: point the
# entry at the moved binary, or the menu launcher cannot start the app.
sed -i 's|^Exec=/usr/games/finsical$|Exec=%{_bindir}/finsical|' %{buildroot}%{_datadir}/applications/dev.finsical.app.desktop

%files
%{_bindir}/finsical
%{_datadir}/finsical
%{_datadir}/applications/dev.finsical.app.desktop
%{_datadir}/icons/hicolor/*/apps/dev.finsical.app.*
%{_datadir}/metainfo/dev.finsical.app.metainfo.xml
%{_mandir}/man6/finsical.6.gz
%dir %{_datadir}/doc/finsical
%doc %{_datadir}/doc/finsical/NEWS.gz
%license %{_datadir}/doc/finsical/copyright
%license %{_datadir}/doc/finsical/THIRD_PARTY_NOTICES.md
