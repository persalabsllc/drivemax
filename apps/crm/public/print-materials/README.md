# Inventory print assets

`ftc-buyers-guide-en.pdf` is the unmodified, static FTC Buyers Guide:
https://www.ftc.gov/system/files/documents/plain-language/buyersguide_eng_2016-11.pdf
Retrieved October 26, 2026. Pages: as-is/dealer-warranty front, implied-warranties-only front, common reverse.

The generator copies the applicable front and reverse, then fills only the intended blanks and checkboxes. Preserve the official wording, layout, black ink, and US Letter page size. Do not add a dealer logo to the Buyers Guide.

`drive-max-logo.png` is a lossless PNG conversion of the CRM's `drive-max-logo.webp`, for embedding in the window sticker.

Default warranty terms come from `assets/forms/Drive_Max_Limited_Powertrain_Warranty.pdf` (DM-W01, Rev 10/2026). Approved Guide terms are versioned per stock unit. A reviewed deal-specific override takes precedence. The full signing packet includes the final official Guide, includes the standard written warranty only for matching coverage, and requires a separate reviewed warranty PDF for custom dealer coverage. The original signed jacket and corrected generated copies are separate Vault records.

## Window sticker specifications

The sticker is a dealer-created document, not a reproduction of the manufacturer's original label. Its total asking price includes the separately itemized administration fee; tax, title, registration and optional products are excluded.

The authenticated `/api/vehicle-specifications` route uses two public sources with no paid API subscription or API key:

- NHTSA vPIC: https://vpic.nhtsa.dot.gov/api/ — VIN-reported engine, horsepower, drivetrain and equipment. Missing values stay blank. Equipment is imported only when reported as standard or explicitly identified (such as airbags); optional and unknown features are not asserted. Flagged VINs or mismatched vehicle identities are not imported.
- FuelEconomy.gov: https://www.fueleconomy.gov/feg/ws/index.shtml — year/make/model configuration menus and primary-fuel city/highway/combined ratings. Staff must select the matching engine/transmission/drivetrain. Electricity ratings use MPGe; plug-in hybrid gasoline-mode ratings are labeled as such. Manual edits remove the EPA attribution.

Specifications and equipment remain editable and apply only to the current printout. Equipment lookup and sticker-only printing leave inventory untouched. Printing the lot Buyers Guide records its terms and archives the prepared Guide PDF. External data requests have timeouts and a one-day cache; provider failures leave manual entry available. The printed footer identifies the data sources and reminds buyers to verify installed equipment.

The Spanish Buyers Guide is the FTC's unmodified three-page publication at
https://consumidor.ftc.gov/sites/default/files/articles/pdf/spdf-0083-guia-comprador.pdf
(SHA-256 04c56ea52392601b9fb594ae838b95e1b3ec2513db9967a5a7d5101ccd0d3aaa).
Its checkboxes and coverage fields use the Spanish form's own coordinates.
